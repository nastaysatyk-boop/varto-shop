import { createWriteStream } from "node:fs";
import { createGunzip, createGzip } from "node:zlib";
import { pipeline } from "node:stream/promises";
import { Readable, Transform } from "node:stream";
import { StringDecoder } from "node:string_decoder";

const repository = process.env.GITHUB_REPOSITORY || "nastaysatyk-boop/varto-shop";
const sourceUrl = "https://github.com/" + repository + "/releases/download/varto-merchant-feed/varto-merchant-feed.xml.gz";
const outputPath = "/tmp/varto-merchant-feed.xml.gz";
const response = await fetch(sourceUrl, {
  headers: { "user-agent": "VARTO-Merchant-Feed-Refresh/1.0" },
  signal: AbortSignal.timeout(60000)
});
if (!response.ok || !response.body) {
  throw new Error("Could not download the previous published feed: HTTP " + response.status);
}

let rewritten = 0;
let alreadyProxy = 0;
let pending = "";
const decoder = new StringDecoder("utf8");
const proxyBase = "https://divine-hat-e7ac.varto-shop.workers.dev/merchant-image?src=";
function rewrite(text) {
  alreadyProxy += (text.match(/\/merchant-image\?src=/g) || []).length;
  return text.replace(/https:\/\/drops\.in\.ua\/img\/p\/[^<>"'\s]+/g, raw => {
    const source = raw.replace(/&amp;/g, "&");
    rewritten++;
    return proxyBase + encodeURIComponent(source);
  });
}
const transform = new Transform({
  transform(chunk, encoding, callback) {
    try {
      pending += decoder.write(chunk);
      let cutoff = Math.max(0, pending.length - 8192);
      const lastImageStart = pending.lastIndexOf("https://drops.in.ua/img/p/", cutoff);
      if (lastImageStart >= 0) cutoff = lastImageStart;
      if (cutoff > 0) {
        this.push(rewrite(pending.slice(0, cutoff)));
        pending = pending.slice(cutoff);
      }
      callback();
    } catch (error) { callback(error); }
  },
  flush(callback) {
    try {
      pending += decoder.end();
      this.push(rewrite(pending));
      callback();
    } catch (error) { callback(error); }
  }
});

await pipeline(
  Readable.fromWeb(response.body),
  createGunzip(),
  transform,
  createGzip({ level: 6 }),
  createWriteStream(outputPath)
);
if (rewritten < 1000 && alreadyProxy < 1000) {
  throw new Error("Only " + rewritten + " supplier image links were rewritten and " + alreadyProxy + " proxy links were found; refusing to publish an unexpected feed.");
}
console.log("MERCHANT_FEED_IMAGE_REFRESH_OK", JSON.stringify({
  source: sourceUrl,
  imageLinksRewritten: rewritten,
  existingProxyLinks: alreadyProxy,
  output: outputPath
}));

// Re-publish the existing feed with the deployed DROPS image proxy; this path avoids D1 reads.
