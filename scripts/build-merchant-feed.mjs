import sax from "sax";
import { createReadStream, createWriteStream } from "node:fs";
import { stat, unlink } from "node:fs/promises";
import { pipeline } from "node:stream/promises";
import { Readable } from "node:stream";
import { createGzip } from "node:zlib";

const base = "https://divine-hat-e7ac.varto-shop.workers.dev";
const key = process.env.CATALOG_IMPORT_KEY;
if (!key) throw new Error("Missing CATALOG_IMPORT_KEY GitHub secret.");

const rawPath = "/tmp/varto-merchant-feed.xml";
const gzipPath = "/tmp/varto-merchant-feed.xml.gz";
let after = 0;
let pageCount = 0;
let rowCount = 0;
let itemCount = 0;
let skippedCount = 0;

function xmlEscape(value) {
  let text = String(value ?? "");
  if (/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uD800-\uDFFF\uFFFE\uFFFF]/.test(text)) {
    text = Array.from(text).filter(ch => {
      const cp = ch.codePointAt(0);
      const valid = cp === 0x09 || cp === 0x0A || cp === 0x0D ||
        (cp >= 0x20 && cp <= 0xD7FF) ||
        (cp >= 0xE000 && cp <= 0xFFFD) ||
        (cp >= 0x10000 && cp <= 0x10FFFF);
      return valid && (cp & 0xFFFF) !== 0xFFFE && (cp & 0xFFFF) !== 0xFFFF;
    }).join("");
  }
  return text.replace(/[&<>"']/g, ch => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&apos;"}[ch]));
}
function imagesOf(value) {
  try {
    const parsed = JSON.parse(String(value || "[]"));
    return Array.isArray(parsed) ? [...new Set(parsed.filter(x => typeof x === "string" && /^https:\/\//i.test(x)))] : [];
  } catch {
    return /^https:\/\//i.test(String(value || "")) ? [String(value)] : [];
  }
}

function merchantImageUrl(value) {
  const source = String(value || "");
  try {
    const parsed = new URL(source);
    if (parsed.protocol === "https:" && parsed.hostname === "drops.in.ua" && parsed.pathname.startsWith("/img/p/")) {
      return base + "/merchant-image?src=" + encodeURIComponent(parsed.href);
    }
  } catch {}
  return source;
}

function descriptionOf(value, name) {
  const clean = String(value || "").replace(/<[^>]*>/g, " ").replace(/&nbsp;/gi, " ").replace(/\s+/g, " ").trim();
  return (clean || ("Товар «" + name + "» в інтернет-магазині ВАРТО. Перед замовленням ми підтвердимо наявність і вартість.")).slice(0, 4500);
}
function itemXml(p) {
  const id = String(p.id || "").trim();
  const name = String(p.name || "").trim();
  const price = Number(p.price);
  const images = imagesOf(p.image);
  if (!id || !name || !Number.isFinite(price) || price <= 0 || !images.length) {
    skippedCount++;
    return "";
  }
  const link = base + "/product/" + encodeURIComponent(id);
  let xml = "<item><g:id>" + xmlEscape(id) + "</g:id><g:title>" + xmlEscape(name.slice(0,150)) + "</g:title><g:description>" + xmlEscape(descriptionOf(p.description, name)) + "</g:description><g:link>" + xmlEscape(link) + "</g:link><g:image_link>" + xmlEscape(merchantImageUrl(images[0])) + "</g:image_link>";
  for (const image of images.slice(1,10)) xml += "<g:additional_image_link>" + xmlEscape(merchantImageUrl(image)) + "</g:additional_image_link>";
  xml += "<g:availability>in_stock</g:availability><g:price>" + price.toFixed(2) + " UAH</g:price><g:condition>new</g:condition>";
  if (String(p.vendor || "").trim()) xml += "<g:brand>" + xmlEscape(String(p.vendor).trim().slice(0,70)) + "</g:brand>";
  if (String(p.category_path || "").trim()) xml += "<g:product_type>" + xmlEscape(String(p.category_path).slice(0,750)) + "</g:product_type>";
  xml += "</item>\n";
  itemCount++;
  return xml;
}

async function* xmlDocument() {
  yield '<?xml version="1.0" encoding="UTF-8"?>\n<rss version="2.0" xmlns:g="http://base.google.com/ns/1.0"><channel><title>ВАРТО</title><link>' + base + '/</link><description>Товари інтернет-магазину ВАРТО</description>\n';
  while (true) {
    const url = base + "/api/merchant-export?after=" + after;
    const response = await fetch(url, {
      headers: { "x-catalog-import-key": key, "accept": "application/json" },
      cache: "no-store",
      signal: AbortSignal.timeout(45000)
    });
    let data;
    try { data = await response.json(); }
    catch { throw new Error("Export page " + pageCount + " returned invalid JSON (HTTP " + response.status + ")."); }
    if (!response.ok || data.status !== "ok" || !Array.isArray(data.products)) {
      throw new Error("Export page " + pageCount + " failed: " + (data.message || "HTTP " + response.status));
    }
    const rows = data.products;
    if (!rows.length) {
      if (!data.complete) throw new Error("Export returned an empty non-final page.");
      break;
    }
    rowCount += rows.length;
    for (const product of rows) {
      const xml = itemXml(product);
      if (xml) yield xml;
    }
    const next = Number(data.nextCursor);
    if (!Number.isSafeInteger(next) || next <= after) throw new Error("Export cursor did not advance.");
    after = next;
    pageCount++;
    if (pageCount % 50 === 0) console.log("EXPORT_PROGRESS", JSON.stringify({ pages: pageCount, rows: rowCount, items: itemCount, cursor: after }));
    if (data.complete) break;
  }
  if (!itemCount) throw new Error("No eligible products were exported.");
  yield "</channel></rss>\n";
}

await pipeline(Readable.from(xmlDocument()), createWriteStream(rawPath));

let parsedItems = 0;
let parseError = null;
const parser = sax.parser(true, { trim: false, normalize: false });
parser.onopentag = node => {
  if (String(node.name).toLowerCase() === "item") parsedItems++;
};
parser.onerror = error => { parseError = error; };
const decoder = new TextDecoder("utf-8", { fatal: true });
for await (const chunk of createReadStream(rawPath)) {
  parser.write(decoder.decode(chunk, { stream: true }));
  if (parseError) throw parseError;
}
const decoderTail = decoder.decode();
if (decoderTail) parser.write(decoderTail);
parser.close();
if (parseError) throw parseError;
if (parsedItems !== itemCount) throw new Error("XML validation item count mismatch: built " + itemCount + ", parsed " + parsedItems + ".");

await pipeline(createReadStream(rawPath), createGzip({ level: 6 }), createWriteStream(gzipPath));
const rawBytes = (await stat(rawPath)).size;
const gzipBytes = (await stat(gzipPath)).size;
await unlink(rawPath);

console.log("MERCHANT_FEED_BUILD_OK", JSON.stringify({
  pages: pageCount,
  rowsRead: rowCount,
  itemsExported: itemCount,
  productsSkipped: skippedCount,
  xmlBytes: rawBytes,
  gzipBytes: gzipBytes,
  gzipFile: gzipPath
}));
