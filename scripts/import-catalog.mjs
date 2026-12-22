import sax from "sax";

const FEED_URL = "https://drops.in.ua/feed/235563f1cc070d84/all/prom.xml";
const WORKER_URL = process.env.WORKER_URL || "https://divine-hat-e7ac.varto-shop.workers.dev";
const KEY = process.env.CATALOG_IMPORT_KEY;
const MAX_BATCH_PRODUCTS = 50;
const MAX_BATCH_BYTES = 120000;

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
  const categoryPath = categories[String(raw.categoryid || raw.categoryId || "")] || "";
  const categoryName = categoryPath.split(" / ").filter(Boolean).at(-1) || "";
  const baseDescription = String(raw.description_ua || raw.description || "").replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
  const params = Array.isArray(raw.params) ? raw.params.filter(p => p && p.name && p.value).map(p => p.name + ": " + p.value) : [];
  const description = [baseDescription, params.length ? "Характеристики:\n" + params.join("\n") : ""].filter(Boolean).join("\n\n");
  const image = JSON.stringify([...new Set(String(raw.picture || "").split("\\n").map(x => x.trim()).filter(x => /^https:\/\//i.test(x)))]);
  if (!id || !name || !Number.isFinite(price) || price <= 0) return null;
  return {
    id, name, price, stock, category: shopCategory(categoryPath, name),
    categoryName, categoryPath, image, description, vendor: String(raw.vendor || "")
  };
}

function buildCategoryPaths(categories, parents) {
  for (const id of Object.keys(categories)) {
    const path = [categories[id]];
    let parent = parents[id], depth = 0;
    while (parent && categories[parent] && depth++ < 8) {
      path.unshift(categories[parent]);
      parent = parents[parent];
    }
    categories[id] = path.join(" / ");
  }
}

async function postBatch(batch, syncToken, cleanup) {
  const response = await fetch(WORKER_URL + "/api/catalog-import-batch", {
    method: "POST",
    headers: { "content-type": "application/json", "x-catalog-import-key": KEY },
    body: JSON.stringify({
      offset: batch.offset,
      nextOffset: batch.nextOffset,
      complete: batch.complete,
      syncToken,
      cleanup,
      products: batch.products
    })
  });
  const resultText = await response.text();
  let result;
  try { result = JSON.parse(resultText); }
  catch { throw new Error("Worker returned non-JSON HTTP " + response.status + ": " + resultText.slice(0, 500)); }
  if (!response.ok || result.status !== "ok") {
    throw new Error("Import failed HTTP " + response.status + ": " + JSON.stringify(result));
  }
  console.log("Saved", result.imported, "products; feed cursor", result.nextOffset, batch.complete ? "(complete)" : "");
}

async function main() {
  const readyRes = await fetch(WORKER_URL + "/api/ready-check", { cache: "no-store" });
  if (!readyRes.ok) throw new Error("Worker readiness HTTP " + readyRes.status);
  const ready = await readyRes.json();
  if (!ready.databaseReady) throw new Error("D1 database is not ready");

  const startResponse = await fetch(WORKER_URL + "/api/catalog-import-start", {
    method: "POST",
    headers: { "x-catalog-import-key": KEY, "cache-control": "no-store" }
  });
  const startText = await startResponse.text();
  let startState;
  try { startState = JSON.parse(startText); }
  catch { throw new Error("Import start returned non-JSON HTTP " + startResponse.status + ": " + startText.slice(0, 400)); }
  if (!startResponse.ok || startState.status !== "ok") {
    throw new Error("Cannot start or resume catalog sync: " + JSON.stringify(startState));
  }
  const startCursor = Number(startState.cursor || 0);
  const syncToken = String(startState.syncToken || "");
  if (!Number.isSafeInteger(startCursor) || startCursor < 0) throw new Error("Saved import cursor is invalid");
  console.log(startState.resumed ? "Resuming" : "Starting fresh", "from feed position:", startCursor, "Existing products:", ready.productCount);
  if (startState.restarted) console.log("Recovered empty interrupted import; restarting from feed position 0.");

  const feed = await fetch(FEED_URL);
  if (!feed.ok || !feed.body) throw new Error("Supplier feed HTTP " + feed.status);

  const parser = sax.createStream(false, { trim: false, normalize: false });
  const categories = {};
  const parents = {};
  let currentOffer = null;
  let currentCategory = null;
  let currentParam = null;
  let activeField = null;
  let categoriesFinalized = false;
  let offerIndex = 0;
  let batchOffset = startCursor;
  let batchScanned = 0;
  let batchProducts = [];
  let queuedWrites = Promise.resolve();
  let totalImported = 0;
  let parseError = null;
  parser.on("error", error => { parseError = error; });

  const enqueue = batch => {
    queuedWrites = queuedWrites.then(async () => {
      await postBatch(batch, syncToken, false);
      totalImported += batch.products.length;
    });
  };

  parser.on("opentag", node => {
    const tag = String(node.name).toLowerCase();
    if (tag === "category") {
      currentCategory = {
        id: String(node.attributes.id || ""),
        parent: String(node.attributes.parentid || node.attributes.parent_id || ""),
        text: ""
      };
    } else if (tag === "param" && currentOffer) {
      currentParam = { name: String(node.attributes.name || node.attributes.NAME || "").trim(), value: "" };
    } else if (tag === "offer") {
      if (!categoriesFinalized) {
        buildCategoryPaths(categories, parents);
        categoriesFinalized = true;
      }
      currentOffer = { id: String(node.attributes.id || "") };
    } else if (currentOffer && !activeField) {
      activeField = tag;
      if (tag === "picture") {
        if (currentOffer.picture === undefined) currentOffer.picture = "";
        else currentOffer.picture += "\\n";
      }
      if (currentOffer[activeField] === undefined) {
        currentOffer[activeField] = "";
      }
    }
  });

  parser.on("text", value => {
    if (currentCategory) currentCategory.text += value;
    else if (currentParam) currentParam.value += value;
    else if (currentOffer && activeField) currentOffer[activeField] += value;
  });
  parser.on("cdata", value => {
    if (currentCategory) currentCategory.text += value;
    else if (currentParam) currentParam.value += value;
    else if (currentOffer && activeField && activeField !== "__skip_picture") currentOffer[activeField] += value;
  });

  parser.on("closetag", name => {
    const tag = String(name).toLowerCase();
    if (tag === "category" && currentCategory) {
      if (currentCategory.id) {
        categories[currentCategory.id] = currentCategory.text.trim();
        if (currentCategory.parent) parents[currentCategory.id] = currentCategory.parent;
      }
      currentCategory = null;
    } else if (tag === "param" && currentOffer && currentParam) {
      if (!Array.isArray(currentOffer.params)) currentOffer.params = [];
      const value = currentParam.value.replace(/\s+/g, " ").trim();
      if (currentParam.name && value) currentOffer.params.push({ name: currentParam.name, value });
      currentParam = null;
    } else if (currentOffer && tag === activeField) {
      activeField = null;
    } else if (tag === "offer" && currentOffer) {
      offerIndex++;
      if (offerIndex > startCursor) {
        const product = cleanOffer(currentOffer, categories);
        if (product) batchProducts.push(product);
        batchScanned++;
        const batchBytes = new TextEncoder().encode(JSON.stringify(batchProducts)).byteLength;
        if (batchProducts.length >= MAX_BATCH_PRODUCTS || batchBytes >= MAX_BATCH_BYTES || batchScanned >= 200) {
          const completed = {
            offset: batchOffset,
            nextOffset: batchOffset + batchScanned,
            products: batchProducts,
            complete: false
          };
          enqueue(completed);
          batchOffset = completed.nextOffset;
          batchScanned = 0;
          batchProducts = [];
        }
      }
      if (offerIndex % 1000 === 0) {
        console.log("Scanned feed offers:", offerIndex, "of which after saved cursor:", Math.max(0, offerIndex - startCursor), "products queued:", totalImported);
      }
      currentOffer = null;
      activeField = null;
    }
  });

  const decoder = new TextDecoder("utf-8");
  try {
    for await (const chunk of feed.body) {
      parser.write(decoder.decode(chunk, { stream: true }));
      // Backpressure: do not let queued database writes grow without bound while parsing.
      await queuedWrites;
    }
    parser.write(decoder.decode());
    parser.end();
    if (parseError) throw parseError;
    await queuedWrites;
  } catch (error) {
    await feed.body.cancel().catch(() => {});
    throw error;
  }

  if (offerIndex === 0) throw new Error("Feed contained no offers; no changes made.");
  if (startCursor > offerIndex) {
    throw new Error("Saved cursor " + startCursor + " exceeds feed offer count " + offerIndex + "; refusing to change cursor.");
  }
  if (startCursor === offerIndex) {
    await postBatch({ offset: startCursor, nextOffset: startCursor, products: [], complete: true }, syncToken, true);
    console.log("Finalized previously imported catalog. Feed offers:", offerIndex);
    return;
  }

  queuedWrites = queuedWrites.then(async () => {
    if (batchScanned > 0) {
      const finalBatch = {
        offset: batchOffset,
        nextOffset: batchOffset + batchScanned,
        products: batchProducts,
        complete: true
      };
      await postBatch(finalBatch, syncToken, Boolean(syncToken));
      totalImported += finalBatch.products.length;
    } else {
      // Finalize and run stale-stock cleanup even when the last full batch ended exactly at the feed boundary.
      await postBatch({ offset: batchOffset, nextOffset: batchOffset, products: [], complete: true }, syncToken, Boolean(syncToken));
    }
  });
  await queuedWrites;
  console.log("IMPORT COMPLETE. Feed offers:", offerIndex, "Products added/updated:", totalImported);
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
