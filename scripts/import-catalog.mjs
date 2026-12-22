import sax from "sax";

const FEED_URL = "https://drops.in.ua/feed/235563f1cc070d84/all/prom.xml";
const WORKER_URL = process.env.WORKER_URL || "https://divine-hat-e7ac.varto-shop.workers.dev";
const KEY = process.env.CATALOG_IMPORT_KEY;
if (!KEY) throw new Error("Missing CATALOG_IMPORT_KEY secret");

function shopCategory(categoryPath, productName) {
  const s = (categoryPath + " " + productName).toLocaleLowerCase("uk");
  if (/дит|детск|іграш|игруш|школ|немовля|малыш|дошкіл/.test(s)) return "kids";
  if (/одяг|взут|одежд|обув|сумк|рюкзак|білизн|бель[её]|куртк|пальт|сукн|плать|футболк|штани|брюк|джинс/.test(s)) return "clothes";
  if (/тварин|животн|питом|зоотовар|корм|кішк|кошк|собак|песик/.test(s)) return "pets";
  if (/авто|автомоб|парктрон|автотовар|автозапчаст|автомобільн|велосипед|мотоцикл/.test(s)) return "auto";
  if (/крас|космет|догляд|уход|парф|манікюр|маникюр|волос|шампун|макіяж|макияж/.test(s)) return "beauty";
  if (/технік|електрон|гаджет|телефон|комп'ют|компьют|заряд|навуш|планшет|телевіз|телевиз|смарт|батаре|кабель/.test(s)) return "tech";
  if (/інструмент|инструмент|будів|строител|ремонт|свердл|дрель|шуруп|кріплен|крепеж/.test(s)) return "tools";
  if (/дім|дом|кух|посуд|інтер|интер|мебл|побут|прибиран|уборк|текстил|постіл|постел|світиль|освещ/.test(s)) return "home";
  return "daily";
}
function cleanOffer(raw, categories) {
  const id = String(raw.id || "");
  const name = String(raw.name_ua || raw.name || "").trim();
  const price = Number(String(raw.price || "").trim().replace(",", "."));
  const stock = Math.max(0, Number(String(raw.stock_quantity || "0").replace(/[^0-9.-]/g, "")) || 0);
  const categoryPath = categories[String(raw.categoryId || "")] || "";
  const categoryName = categoryPath.split(" / ").filter(Boolean).at(-1) || "";
  const description = String(raw.description_ua || raw.description || "").replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").slice(0, 220);
  if (!id || !name || !Number.isFinite(price) || price <= 0) return null;
  return {
    id, name, price, stock, category: shopCategory(categoryPath, name),
    categoryName, categoryPath, image: String(raw.picture || ""),
    description, vendor: String(raw.vendor || "")
  };
}
async function main() {
  const readyRes = await fetch(WORKER_URL + "/api/ready-check");
  if (!readyRes.ok) throw new Error("Worker readiness HTTP " + readyRes.status);
  const ready = await readyRes.json();
  if (!ready.databaseReady) throw new Error("D1 database is not ready");
  let cursor = Number(ready.importCursor || 0);
  console.log("Starting from saved feed position:", cursor, "Existing products:", ready.productCount);

  const feed = await fetch(FEED_URL);
  if (!feed.ok || !feed.body) throw new Error("Supplier feed HTTP " + feed.status);
  const parser = sax.createStream(false, { trim: false, normalize: false });
  const categories = {};
  const parents = {};
  let currentOffer = null;
  let currentCategory = null;
  let activeField = null;
  const offers = [];
  parser.on("opentag", node => {
    const tag = String(node.name).toLowerCase();
    if (tag === "category") {
      currentCategory = { id: String(node.attributes.id || ""), parent: String(node.attributes.parentid || node.attributes.parent_id || ""), text: "" };
    } else if (tag === "offer") {
      currentOffer = { id: String(node.attributes.id || "") };
    } else if (currentOffer && !activeField) {
      activeField = tag;
      if (currentOffer[activeField] === undefined) currentOffer[activeField] = "";
    }
  });
  parser.on("text", value => {
    if (currentCategory) currentCategory.text += value;
    else if (currentOffer && activeField) currentOffer[activeField] += value;
  });
  parser.on("cdata", value => {
    if (currentCategory) currentCategory.text += value;
    else if (currentOffer && activeField) currentOffer[activeField] += value;
  });
  parser.on("closetag", name => {
    const tag = String(name).toLowerCase();
    if (tag === "category" && currentCategory) {
      if (currentCategory.id) {
        categories[currentCategory.id] = currentCategory.text.trim();
        if (currentCategory.parent) parents[currentCategory.id] = currentCategory.parent;
      }
      currentCategory = null;
    } else if (currentOffer && tag === activeField) {
      activeField = null;
    } else if (tag === "offer" && currentOffer) {
      offers.push(currentOffer);
      currentOffer = null;
      activeField = null;
    }
  });
  const decoder = new TextDecoder("utf-8");
  await new Promise((resolve, reject) => {
    parser.on("error", reject);
    parser.on("end", resolve);
    feed.body.pipeTo(new WritableStream({
      write(chunk) { parser.write(decoder.decode(chunk, { stream: true })); },
      close() { parser.write(decoder.decode()); parser.end(); }
    })).catch(reject);
  });

  for (const id of Object.keys(categories)) {
    const path = [categories[id]];
    let parent = parents[id], depth = 0;
    while (parent && categories[parent] && depth++ < 8) {
      path.unshift(categories[parent]);
      parent = parents[parent];
    }
    categories[id] = path.join(" / ");
  }
  console.log("Feed parsed. Offers:", offers.length, "Categories:", Object.keys(categories).length);
  if (cursor > offers.length) throw new Error("Saved cursor " + cursor + " exceeds feed offer count " + offers.length + "; refusing to change cursor.");

  while (cursor < offers.length) {
    const nextOffset = Math.min(cursor + 50, offers.length);
    const products = [];
    for (let i = cursor; i < nextOffset; i++) {
      const product = cleanOffer(offers[i], categories);
      if (product) products.push(product);
    }
    for (let start = 0; start < products.length || (start === 0 && products.length === 0); start += 50) {
      const batch = products.slice(start, start + 50);
      const finalBatch = start + 50 >= products.length;
      const response = await fetch(WORKER_URL + "/api/catalog-import-batch", {
        method: "POST",
        headers: { "content-type": "application/json", "x-catalog-import-key": KEY },
        body: JSON.stringify({
          offset: cursor,
          nextOffset,
          complete: nextOffset >= offers.length && finalBatch,
          products: batch
        })
      });
      const resultText = await response.text();
      let result;
      try { result = JSON.parse(resultText); } catch { throw new Error("Worker returned non-JSON HTTP " + response.status + ": " + resultText.slice(0, 500)); }
      if (!response.ok || result.status !== "ok") throw new Error("Import failed HTTP " + response.status + ": " + JSON.stringify(result));
      console.log("Saved", batch.length, "products; feed cursor", nextOffset, "/", offers.length);
      if (finalBatch) break;
    }
    cursor = nextOffset;
  }
  if (offers.length === 0) throw new Error("Feed contained no offers; no changes made.");
  console.log("IMPORT COMPLETE. Feed offers:", offers.length);
}
main().catch(error => { console.error(error); process.exitCode = 1; });
