import sax from "sax";

const FEED_URL = "https://drops.in.ua/feed/235563f1cc070d84/all/prom.xml";
const WORKER_URL = process.env.WORKER_URL || "https://divine-hat-e7ac.varto-shop.workers.dev";
const KEY = process.env.CATALOG_IMPORT_KEY;
const MAX_BATCH_PRODUCTS = 50;
const MAX_BATCH_BYTES = 120000;

if (!KEY) throw new Error("Missing CATALOG_IMPORT_KEY secret");

function shopCategory(categoryPath, productName) {
  const path = String(categoryPath || "").toLocaleLowerCase("uk");
  const name = String(productName || "").toLocaleLowerCase("uk");
  const s = path + " " + name;
  // Спочатку вузькі категорії, щоб дитячий одяг не потрапляв у загальний одяг.
  const rules = [
    ["kids", /дит|детск|іграш|игруш|школ|немовля|малыш|дошкіл|дитяч|детск|підлітк|подрост/],
    ["clothes", /одяг|одежд|білизн|бель[её]|куртк|пальт|сукн|плать|футболк|штани|брюк|джинс|светр|кофт|сорочк|спідниц|юбк|шкарпет|носк/],
    ["shoes", /взут|обув|кросів|кроссов|черевик|ботин|туфл|сандал|капц|тапоч|чобот|сапог/],
    ["bags", /сумк|рюкзак|валіз|чемодан|гаманець|кошел|портмоне/],
    ["pets", /тварин|животн|питом|зоотовар|корм для|кішк|кошк|собак|песик|акваріум|аквариум/],
    ["auto", /авто|автомоб|парктрон|автотовар|автозапчаст|автомобільн|мотоцикл|автомагнітол|автокрісл/],
    ["bikes", /велосипед|самокат|ролик|скейтборд|велотовар|велосипедн/],
    ["beauty", /крас|космет|догляд|уход|парф|манікюр|маникюр|волос|шампун|макіяж|макияж|крем для обличчя|гель для душу/],
    ["health", /здоров|гігієн|гигиен|медич|медицин|тонометр|термометр|масажер|массажер|ортопед/],
    ["phones", /телефон|смартфон|чохол|чехол|захисне скло|защитное стекло|power bank|павербанк/],
    ["computers", /комп'ют|компьют|ноутбук|монітор|монитор|клавіатур|клавиатур|миша комп|комп'ютерн|компьютерн/],
    ["electronics", /електрон|электрон|гаджет|навуш|наушник|планшет|телевіз|телевиз|смарт|кабель|заряд|батаре|акустик|колонк|проектор/],
    ["appliances", /побутов|технік|техника|пилосос|пылесос|пральн|стиральн|холодильник|мікрохвиль|микроволнов|блендер|міксер|миксер|кавовар|кофевар|чайник|мультивар|фен |праск|утюг/],
    ["tools", /інструмент|инструмент|будів|строител|ремонт|свердл|дрель|шуруп|кріплен|крепеж|ключі гайков|набір інструмент/],
    ["garden", /сад|город|дач|рослин|растен|насін|семян|полив|газон|теплиц|садов|городск|мангал|гриль|поливаль/],
    ["sports", /спорт|фітнес|фитнес|тренаж|йога|туризм|рибал|рыбал|намет|палатк|спальник|тактичн|спортивн/],
    ["stationery", /канцеляр|папір|бумаг|зошит|тетрад|ручк|олівц|карандаш|маркер|папка|скетчбук/],
    ["lighting", /світиль|освещ|ламп|люстр|ліхтар|фонар|нічник|ночник|підсвіч|подсвет/],
    ["kitchen", /кух|посуд|сковор|кастрюл|таріл|тарел|чашк|стакан|контейнер для|термос|обробн|нож кух/],
    ["furniture", /мебл|стіл|стол |стілець|стул|шаф|полиц|стелаж|крісло|кресло|ліжк|кроват/],
    ["home", /дім|дом |інтер|интер|текстил|постіл|постел|декор|штор|килим|ковер|прибиран|уборк|зберіган|хранен|ванн|туалет|господар/],
    ["food", /продукт харч|їжа|пища|напій|напит|солодощ|кондитер|чай |кава |кофе |спеції|специи/],
    ["gifts", /подар|сувенір|сувенир|святков|декорац|листівк|открытк|упаковк/]
  ];
  for (const [category, pattern] of rules) if (pattern.test(s)) return category;
  return "other";
}

function cleanOffer(raw, categories) {
  const id = String(raw.id || "");
  const name = String(raw.name_ua || raw.name || "").trim();
  const price = Number(String(raw.price || "").trim().replace(",", "."));
  const stock = Math.max(0, Number(String(raw.stock_quantity || "0").replace(/[^0-9.-]/g, "")) || 0);
  const categoryPath = categories[String(raw.categoryid || raw.categoryId || "")] || "Без категорії";
  const categoryName = categoryPath.split(" / ").filter(Boolean).at(-1) || "Без категорії";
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
    categories[id] = path.filter((part, index) => index === 0 || part !== path[index - 1]).join(" / ");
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

  // DROPS closes long full-feed connections after roughly 32 MB.
  // Capture a stable byte-range validator, then read the XML in bounded pieces.
  const probe = await fetch(FEED_URL, {
    headers: { range: "bytes=0-0", "accept-encoding": "identity" },
    cache: "no-store"
  });
  const contentRange = probe.headers.get("content-range") || "";
  const rangeMatch = contentRange.match(/^bytes 0-0\/(\d+)$/);
  const feedETag = probe.headers.get("etag") || "";
  let feedBytes = 0;
  let initialByte = null;
  if (probe.status === 206 && rangeMatch) {
    feedBytes = Number(rangeMatch[1]);
    await probe.body?.cancel().catch(() => {});
  } else if (probe.status === 200 && probe.body) {
    // DROPS ignores a range beginning at byte zero. Read only the first byte
    // from that full response, then resume with true byte ranges from offset 1.
    const contentLength = Number(probe.headers.get("content-length") || 0);
    const reader = probe.body.getReader();
    const first = await reader.read();
    if (!first.value || first.value.byteLength < 1) {
      await reader.cancel().catch(() => {});
      throw new Error("Supplier returned an empty feed while probing byte zero.");
    }
    initialByte = first.value.slice(0, 1);
    await reader.cancel().catch(() => {});
    feedBytes = contentLength;
  } else {
    await probe.body?.cancel().catch(() => {});
    throw new Error("Supplier feed probe failed: HTTP " + probe.status + ", Content-Range " + contentRange);
  }
  if (!Number.isSafeInteger(feedBytes) || feedBytes < 2) throw new Error("Supplier feed size is invalid or missing Content-Length.");
  console.log("Supplier feed size:", feedBytes, "bytes; byte-range mode enabled.", initialByte ? "Byte zero read from ignored full response." : "");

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
        id: String(node.attributes.ID || node.attributes.id || ""),
        parent: String(node.attributes.PARENTID || node.attributes.parentId || node.attributes.parentid || node.attributes.parent_id || ""),
        text: ""
      };
    } else if (tag === "param" && currentOffer) {
      currentParam = { name: String(node.attributes.name || node.attributes.NAME || "").trim(), value: "" };
    } else if (tag === "offer") {
      if (!categoriesFinalized) {
        buildCategoryPaths(categories, parents);
        categoriesFinalized = true;
      }
      currentOffer = { id: String(node.attributes.ID || node.attributes.id || "") };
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
  const RANGE_BYTES = 8 * 1024 * 1024;
  try {
    // The origin inconsistently ignores a large range beginning at byte zero.
    // Fetch byte zero alone, then all remaining ranges start at byte one.
    let byteOffset = 0;
    if (initialByte) {
      parser.write(decoder.decode(initialByte, { stream: true }));
      byteOffset = 1;
    }
    while (byteOffset < feedBytes) {
      const rangeEnd = byteOffset === 0 ? 0 : Math.min(feedBytes - 1, byteOffset + RANGE_BYTES - 1);
      const expectedLength = rangeEnd - byteOffset + 1;
      let rangeBytes = null;
      let lastRangeError = null;

      for (let attempt = 1; attempt <= 3 && !rangeBytes; attempt++) {
        try {
          const headers = {
            range: "bytes=" + byteOffset + "-" + rangeEnd,
            "accept-encoding": "identity"
          };
          if (feedETag) headers["if-range"] = feedETag;
          const response = await fetch(FEED_URL, {
            headers,
            cache: "no-store",
            signal: AbortSignal.timeout(45000)
          });
          const receivedRange = response.headers.get("content-range") || "";
          const match = receivedRange.match(/^bytes (\d+)-(\d+)\/(\d+)$/);
          if (response.status !== 206 || !match ||
              Number(match[1]) !== byteOffset ||
              Number(match[2]) !== rangeEnd ||
              Number(match[3]) !== feedBytes ||
              (feedETag && response.headers.get("etag") && response.headers.get("etag") !== feedETag)) {
            await response.body?.cancel().catch(() => {});
            throw new Error("Unexpected supplier range response at byte " + byteOffset +
              ": HTTP " + response.status + ", Content-Range " + receivedRange);
          }
          const received = new Uint8Array(await response.arrayBuffer());
          if (received.byteLength !== expectedLength) {
            throw new Error("Supplier range length mismatch at byte " + byteOffset +
              ": expected " + expectedLength + ", received " + received.byteLength);
          }
          rangeBytes = received;
        } catch (error) {
          lastRangeError = error;
          console.warn("Feed range retry", byteOffset, "-", rangeEnd, "attempt", attempt, String(error?.message || error));
          if (attempt < 3) await new Promise(resolve => setTimeout(resolve, attempt * 1200));
        }
      }

      if (!rangeBytes) throw new Error("Could not download supplier feed range at byte " + byteOffset + ": " + String(lastRangeError?.message || lastRangeError));
      parser.write(decoder.decode(rangeBytes, { stream: true }));
      if (parseError) throw parseError;
      // Backpressure: wait for all writes produced by this range before fetching another.
      await queuedWrites;
      byteOffset = rangeEnd + 1;
      if (byteOffset === 1 || byteOffset % (64 * 1024 * 1024) < RANGE_BYTES || byteOffset === feedBytes) {
        console.log("Read supplier feed bytes:", byteOffset, "of", feedBytes, "offers:", offerIndex);
      }
    }
    parser.write(decoder.decode());
    parser.end();
    if (parseError) throw parseError;
    await queuedWrites;
  } catch (error) {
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
