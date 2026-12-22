import sax from "sax";

const FEED_URL = "https://drops.in.ua/feed/235563f1cc070d84/all/prom.xml";
const response = await fetch(FEED_URL, { headers: { "user-agent": "VARTO-feed-diagnostic/1.0" } });
console.log("FEED_RESPONSE", JSON.stringify({
  status: response.status,
  ok: response.ok,
  contentType: response.headers.get("content-type"),
  contentLength: response.headers.get("content-length"),
  contentEncoding: response.headers.get("content-encoding")
}));
if (!response.ok || !response.body) throw new Error("Feed HTTP " + response.status);

const parser = sax.createStream(false, { trim: false, normalize: false });
const decoder = new TextDecoder("utf-8");
let offer = null;
let field = null;
let count = 0;
let categories = 0;
let categorySamples = [];
let sampleCount = 0;
let bytesRead = 0;
let preview = "";
let parserError = null;

parser.on("error", error => { parserError = error; });
parser.on("opentag", node => {
  const tag = String(node.name).toLowerCase();
  if (tag === "category") {
    categories++;
    if (categorySamples.length < 8) categorySamples.push({ attrs: node.attributes, textTag: node.name });
    return;
  }
  if (tag === "offer") { offer = { _attributes: node.attributes }; return; }
  if (offer && !field) {
    field = tag;
    if (offer[field] === undefined) offer[field] = "";
  }
});
parser.on("text", value => { if (offer && field) offer[field] += value; });
parser.on("cdata", value => { if (offer && field) offer[field] += value; });
parser.on("closetag", name => {
  const tag = String(name).toLowerCase();
  if (offer && tag === field) field = null;
  if (tag === "offer" && offer) {
    count++;
    if (count <= 5) {
      console.log("OFFER_SAMPLE", count, JSON.stringify({
        attrs: offer._attributes,
        keys: Object.keys(offer).filter(k => k !== "_attributes"),
        name: offer.name,
        name_ua: offer.name_ua,
        price: offer.price,
        stock_quantity: offer.stock_quantity,
        categoryid: offer.categoryid,
        categoryId: offer.categoryId,
        picture: offer.picture ? String(offer.picture).slice(0,120) : ""
      }));
    }
    offer = null;
    field = null;
  }
});

const reader = response.body.getReader();
while (count < 5) {
  const { value, done } = await reader.read();
  if (done) break;
  bytesRead += value.byteLength;
  const decoded = decoder.decode(value, { stream: true });
  if (preview.length < 700) preview += decoded.slice(0, 700 - preview.length);
  parser.write(decoded);
  if (parserError) throw parserError;
}
await reader.cancel().catch(() => {});
console.log("FEED_PREVIEW", JSON.stringify(preview.slice(0,700)));
console.log("DIAGNOSTIC", JSON.stringify({
  bytesRead, offersRead: count, categoriesSeen: categories,
  categoryAttributeSamples: categorySamples, parserError: parserError ? String(parserError.message) : null
}));
if (count === 0) console.log("NO_OFFERS_FOUND_IN_READ_SAMPLE");

for (const start of [0, 1, 30 * 1024 * 1024]) {
  const end = start === 0 ? 0 : start + 1024 * 1024 - 1;
  const ranged = await fetch(FEED_URL, {
    headers: { range: "bytes=" + start + "-" + end, "accept-encoding": "identity" },
    cache: "no-store"
  });
  const reader = ranged.body?.getReader();
  let firstChunk = new Uint8Array();
  if (reader) {
    const part = await reader.read();
    if (!part.done) firstChunk = part.value.slice(0, 1024);
    await reader.cancel().catch(() => {});
  }
  console.log("RANGE_PROBE", JSON.stringify({
    requestedStart: start,
    requestedEnd: end,
    status: ranged.status,
    contentRange: ranged.headers.get("content-range"),
    contentEncoding: ranged.headers.get("content-encoding"),
    contentLength: ranged.headers.get("content-length"),
    etag: ranged.headers.get("etag"),
    lastModified: ranged.headers.get("last-modified"),
    firstChunkBytes: firstChunk.byteLength,
    firstBytes: Array.from(firstChunk.slice(0,12))
  }));
}

