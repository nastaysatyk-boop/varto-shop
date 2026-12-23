import sax from "sax";

const url = "https://divine-hat-e7ac.varto-shop.workers.dev/merchant-feed.xml";
const maxBytes = 64 * 1024 * 1024;
const response = await fetch(url, {
  headers: { "user-agent": "VARTO-merchant-feed-validator/1.0", "accept": "application/xml" },
  cache: "no-store",
  signal: AbortSignal.timeout(120000)
});
console.log("HTTP", JSON.stringify({
  status: response.status,
  ok: response.ok,
  contentType: response.headers.get("content-type"),
  cacheControl: response.headers.get("cache-control"),
  contentLength: response.headers.get("content-length")
}));
if (!response.ok || !response.body) throw new Error("Merchant feed HTTP " + response.status);

const parser = sax.createStream(true, { trim: false, normalize: false });
let parserError = null;
let bytesRead = 0;
let tail = "";
let root = "";
let channel = false;
let itemCount = 0;
parser.on("opentag", node => {
  const name = String(node.name).toLowerCase();
  if (!root) root = name;
  if (name === "channel") channel = true;
  if (name === "item") itemCount++;
});
parser.on("error", error => {
  if (!parserError) parserError = {
    message: String(error.message || error),
    line: parser._parser?.line ?? null,
    column: parser._parser?.column ?? null,
    position: parser._parser?.position ?? null
  };
});

const reader = response.body.getReader();
const decoder = new TextDecoder("utf-8", { fatal: true });
let reachedEnd = false;
while (bytesRead < maxBytes) {
  const { value, done } = await reader.read();
  if (done) { reachedEnd = true; break; }
  bytesRead += value.byteLength;
  const decoded = decoder.decode(value, { stream: true });
  tail = (tail + decoded).slice(-5000);
  try { parser.write(decoded); }
  catch (error) {
    parserError ||= { message: String(error.message || error), line: null, column: null, position: null };
  }
  if (parserError) break;
}
if (parserError) {
  await reader.cancel().catch(() => {});
  console.log("XML_INVALID", JSON.stringify({ ...parserError, bytesRead, root, channel, itemCount, contextTail: tail.slice(-1800) }));
  process.exitCode = 1;
} else if (reachedEnd) {
  try { parser.end(decoder.decode()); }
  catch (error) { parserError = { message: String(error.message || error) }; }
  if (parserError) {
    console.log("XML_INVALID_AT_END", JSON.stringify({ ...parserError, bytesRead, root, channel, itemCount }));
    process.exitCode = 1;
  } else {
    console.log("XML_VALID", JSON.stringify({ bytesRead, root, channel, itemCount }));
  }
} else {
  await reader.cancel().catch(() => {});
  console.log("XML_PARTIAL_NO_ERROR", JSON.stringify({ bytesRead, maxBytes, root, channel, itemCount, note: "No XML parser error in the inspected prefix; full feed was not downloaded." }));
}

// Keep this file as the trigger target for the live Merchant XML validation workflow.
