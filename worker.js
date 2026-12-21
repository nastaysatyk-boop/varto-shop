const FEED_URL = "https://drops.in.ua/feed/235563f1cc070d84/all/prom.xml";

function xmlText(value) {
  return String(value || "")
    .replace(/^<!\[CDATA\[/, "").replace(/\]\]>$/, "")
    .replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .trim();
}
function xmlTag(xml, name) {
  const match = xml.match(new RegExp("<" + name + "(?:\\s[^>]*)?>([\\s\\S]*?)</" + name + ">"));
  return match ? xmlText(match[1]) : "";
}
function readCategories(prefix) {
  const categories = {};
  const parents = {};
  for (const match of prefix.matchAll(/<category\b([^>]*)>([\s\S]*?)<\/category>/gi)) {
    const attrs = match[1] || "";
    const id = (attrs.match(/\bid=["']([^"']+)["']/i) || [])[1];
    const parent = (attrs.match(/\bparentId=["']([^"']+)["']/i) || attrs.match(/\bparent_id=["']([^"']+)["']/i) || [])[1];
    if (id) {
      categories[id] = xmlText(match[2]);
      if (parent) parents[id] = parent;
    }
  }
  for (const id of Object.keys(categories)) {
    const path = [categories[id]];
    let parent = parents[id], depth = 0;
    while (parent && categories[parent] && depth++ < 8) {
      path.unshift(categories[parent]);
      parent = parents[parent];
    }
    categories[id] = path.join(" / ");
  }
  return categories;
}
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
function parseOffer(offer, categories) {
  const id = (offer.match(/<offer\b[^>]*\bid=["']([^"']+)["']/i) || [])[1] || "";
  const name = xmlTag(offer, "name_ua") || xmlTag(offer, "name");
  const price = Number(xmlTag(offer, "price").replace(",", "."));
  const stockText = xmlTag(offer, "stock_quantity") || "0";
  const stock = Math.max(0, Number(stockText.replace(/[^0-9.-]/g, "")) || 0);
  const categoryId = xmlTag(offer, "categoryId");
  const categoryPath = categories[categoryId] || "";
  const categoryName = categoryPath.split(" / ").filter(Boolean).at(-1) || "";
  const picture = [...offer.matchAll(/<picture>([\s\S]*?)<\/picture>/gi)].map(m => xmlText(m[1]))[0] || "";
  const description = xmlTag(offer, "description_ua") || xmlTag(offer, "description");
  const cleanDescription = description.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").slice(0, 220);
  if (!id || !name || !Number.isFinite(price) || price <= 0) return null;
  return { id, name, price, stock, category: shopCategory(categoryPath, name), categoryName, categoryPath, image: picture, description: cleanDescription, vendor: xmlTag(offer, "vendor") };
}
async function getProducts(url, env) {
  if (!env.DB) return Response.json({ status: "error", message: "База каталогу не підключена." }, { status: 503 });
  const offset = Math.max(0, Math.min(1000000, Number(url.searchParams.get("offset")) || 0));
  const limit = Math.max(1, Math.min(48, Number(url.searchParams.get("limit")) || 24));
  const category = url.searchParams.get("category") || "all";
  try {
    const query = category === "all"
      ? env.DB.prepare("SELECT id, name, price, stock, category, category_name AS categoryName, category_path AS categoryPath, image, description, vendor FROM products WHERE stock > 0 ORDER BY name LIMIT ? OFFSET ?").bind(limit, offset)
      : env.DB.prepare("SELECT id, name, price, stock, category, category_name AS categoryName, category_path AS categoryPath, image, description, vendor FROM products WHERE stock > 0 AND category = ? ORDER BY name LIMIT ? OFFSET ?").bind(category, limit, offset);
    const result = await query.all();
    const products = result.results || [];
    return Response.json({ status: "ok", products, offset, nextOffset: offset + products.length, hasMore: products.length === limit, source: "d1" }, { headers: { "cache-control": "public, max-age=60" } });
  } catch (error) {
    return Response.json({ status: "error", message: "Помилка читання каталогу: " + String(error?.message || error) }, { status: 500 });
  }
}

async function importCatalogBatch(request, env, url) {
  if (!env.DB) return Response.json({ status: "error", message: "База даних не підключена." }, { status: 503 });
  const encodedImportKey = request.headers.get("x-catalog-import-key-b64") || "";
  let suppliedImportKey = "";
  try {
    const base64 = encodedImportKey.replace(/-/g, "+").replace(/_/g, "/");
    const binary = atob(base64);
    const bytes = Uint8Array.from(binary, char => char.charCodeAt(0));
    suppliedImportKey = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch (_) {
    suppliedImportKey = "";
  }
  if (!env.CATALOG_IMPORT_KEY || suppliedImportKey !== env.CATALOG_IMPORT_KEY) {
    return Response.json({
      status: "error",
      message: "Доступ до імпорту заборонено.",
      diagnostic: {
        secretConfigured: Boolean(env.CATALOG_IMPORT_KEY),
        encodedHeaderReceived: Boolean(encodedImportKey),
        decodedLength: suppliedImportKey.length,
        configuredLength: String(env.CATALOG_IMPORT_KEY || "").length,
        match: false
      }
    }, { status: 403, headers: { "cache-control": "no-store" } });
  }
  let offset = Math.max(0, Math.min(1000000, Number(url.searchParams.get("offset")) || 0));
  if (!url.searchParams.has("offset")) {
    const saved = await env.DB.prepare("SELECT value FROM catalog_meta WHERE key = ?").bind("import_cursor").first();
    offset = Math.max(0, Math.min(1000000, Number(saved?.value) || 0));
  }
  const batchSize = 200;
  let stage = "fetch_feed";
  let response;
  try {
    response = await fetch(FEED_URL);
  } catch (error) {
    return Response.json({ status:"error", stage:"fetch_feed", message:String(error?.message || error), errorName:String(error?.name || "Error") }, { status:502 });
  }
  if (!response.ok || !response.body) return Response.json({ status: "error", stage:"fetch_feed", message: "Фід постачальника недоступний.", httpStatus: response.status }, { status: 502 });
  stage = "read_feed";
  let reader;
  try { reader = response.body.getReader(); }
  catch (error) { return Response.json({ status:"error", stage:"open_stream", message:String(error?.message || error), errorName:String(error?.name || "Error") }, { status:502 }); }
  const decoder = new TextDecoder("utf-8");
  let buffer = "", categories = {}, inOffers = false, offerIndex = 0, bytesScanned = 0, done = false;
  const products = [];
  try {
    while (true) {
      const part = await reader.read();
      if (part.done) { done = true; break; }
      bytesScanned += part.value.byteLength;
      buffer += decoder.decode(part.value, { stream: true });
      if (!inOffers) {
        const firstOffer = buffer.search(/<offer\b/i);
        if (firstOffer === -1) continue;
        categories = readCategories(buffer.slice(0, firstOffer));
        buffer = buffer.slice(firstOffer);
        inOffers = true;
      }
      while (true) {
        const first = buffer.search(/<offer\b/i);
        if (first === -1) { buffer = buffer.slice(-16); break; }
        if (first > 0) buffer = buffer.slice(first);
        const close = buffer.indexOf("</offer>");
        if (close === -1) break;
        const offer = buffer.slice(0, close + 8);
        buffer = buffer.slice(close + 8);
        if (offerIndex >= offset && offerIndex < offset + batchSize) {
          const p = parseOffer(offer, categories);
          if (p) products.push(p); // Persist zero stock too, so sold-out products disappear from the storefront.
        }
        offerIndex++;
        if (offerIndex >= offset + batchSize) {
          await reader.cancel().catch(() => {});
          done = false;
          break;
        }
      }
      if (offerIndex >= offset + batchSize) break;
    }
    await reader.cancel().catch(() => {});
    stage = "write_products";
    if (products.length) {
      const statements = products.map(p => env.DB.prepare(
        "INSERT INTO products (id,name,price,stock,category,category_name,category_path,image,description,vendor,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,CURRENT_TIMESTAMP) ON CONFLICT(id) DO UPDATE SET name=excluded.name,price=excluded.price,stock=excluded.stock,category=excluded.category,category_name=excluded.category_name,category_path=excluded.category_path,image=excluded.image,description=excluded.description,vendor=excluded.vendor,updated_at=CURRENT_TIMESTAMP"
      ).bind(p.id,p.name,p.price,p.stock,p.category,p.categoryName,p.categoryPath,p.image,p.description,p.vendor));
      for (let i=0; i<statements.length; i+=100) await env.DB.batch(statements.slice(i,i+100));
    }
    stage = "save_cursor";
    const nextOffset = offset + (offerIndex - offset);
    await env.DB.prepare("INSERT INTO catalog_meta (key,value,updated_at) VALUES ('import_cursor',?,CURRENT_TIMESTAMP) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=CURRENT_TIMESTAMP").bind(String(nextOffset)).run();
    await env.DB.prepare("INSERT INTO catalog_meta (key,value,updated_at) VALUES ('import_status',?,CURRENT_TIMESTAMP) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=CURRENT_TIMESTAMP").bind(done ? "complete" : "in_progress").run();
    return Response.json({ status:"ok", imported:products.length, scannedOffers:offerIndex-offset, nextOffset, complete:done, bytesScanned });
  } catch (error) {
    await reader.cancel().catch(() => {});
    return Response.json({ status:"error", stage, message:String(error?.message || error), errorName:String(error?.name || "Error"), details:String(error?.stack || "").slice(0,1200), bytesScanned, offset, offersScanned:offerIndex-offset, productsParsed:products.length }, { status:500 });
  }
}

function htmlEscape(value) {
  return String(value ?? "").replace(/[&<>"']/g, ch => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[ch]));
}

async function findFeedProducts(ids) {
  const wanted = new Set(ids);
  const found = new Map();
  const response = await fetch(FEED_URL);
  if (!response.ok || !response.body) throw new Error("Прайс постачальника тимчасово недоступний.");
  const reader = response.body.getReader();
  const decoder = new TextDecoder("utf-8");
  let buffer = "", categories = {}, inOffers = false;
  try {
    while (true) {
      const part = await reader.read();
      if (part.done) break;
      buffer += decoder.decode(part.value, { stream: true });
      if (!inOffers) {
        const firstOffer = buffer.search(/<offer\b/i);
        if (firstOffer === -1) continue;
        const prefix = buffer.slice(0, firstOffer);
        categories = readCategories(prefix);
        buffer = buffer.slice(firstOffer);
        inOffers = true;
      }
      while (true) {
        const start = buffer.search(/<offer\b/i);
        if (start === -1) { buffer = buffer.slice(-16); break; }
        if (start > 0) buffer = buffer.slice(start);
        const end = buffer.indexOf("</offer>");
        if (end === -1) break;
        const offer = buffer.slice(0, end + 8);
        buffer = buffer.slice(end + 8);
        const id = (offer.match(/<offer\b[^>]*\bid=["']([^"']+)["']/i) || [])[1] || "";
        if (wanted.has(id) && !found.has(id)) {
          const product = parseOffer(offer, categories);
          if (product) found.set(id, product);
          if (found.size === wanted.size) {
            await reader.cancel().catch(() => {});
            return found;
          }
        }
      }
    }
    return found;
  } finally {
    await reader.cancel().catch(() => {});
  }
}

async function createOrder(request, env) {
  if (request.method !== "POST") return Response.json({ error: "Метод не підтримується." }, { status: 405 });
  if (!env.TELEGRAM_BOT_TOKEN) return Response.json({ error: "Прийом замовлень ще не підключено. Спробуй пізніше." }, { status: 503 });
  let data;
  try { data = await request.json(); } catch { return Response.json({ error: "Перевір дані замовлення." }, { status: 400 }); }
  const name = String(data.name || "").trim().replace(/\s+/g, " ").slice(0, 100);
  const phone = String(data.phone || "").trim().slice(0, 40);
  const deliveryService = String(data.delivery_service || "").trim();
  const city = String(data.city || "").trim().slice(0, 120);
  const warehouse = String(data.warehouse || "").trim().slice(0, 180);
  const comment = String(data.comment || "").trim().slice(0, 500);
  const externalOrderId = String(data.external_order_id || "").trim().slice(0, 100);
  if (data.privacy_consent !== "on" && data.privacy_consent !== true) {
    return Response.json({ error: "Підтверди згоду на обробку персональних даних перед оформленням замовлення." }, { status: 400 });
  }
  if (name.split(" ").filter(Boolean).length < 2 || phone.length < 9 || !["np", "ukrposhta"].includes(deliveryService) || city.length < 2 || warehouse.length < 2 || !externalOrderId) {
    return Response.json({ error: "Вкажи ім’я та прізвище, телефон, службу доставки, місто й відділення." }, { status: 400 });
  }
  if (!Array.isArray(data.items) || data.items.length < 1 || data.items.length > 20) {
    return Response.json({ error: "У замовленні має бути від 1 до 20 позицій." }, { status: 400 });
  }
  const requested = [];
  for (const item of data.items) {
    const id = String(item.id || "").trim().slice(0, 80);
    const qty = Math.floor(Number(item.qty));
    if (!id || !Number.isInteger(qty) || qty < 1 || qty > 99) {
      return Response.json({ error: "Одна з позицій замовлення має некоректні дані." }, { status: 400 });
    }
    requested.push({ id, qty });
  }
  let currentProducts;
  try {
    currentProducts = await findFeedProducts(requested.map(item => item.id));
  } catch {
    return Response.json({ error: "Не вдалося перевірити актуальні ціни та наявність. Спробуй пізніше." }, { status: 502 });
  }
  const priceChanges = [];
  for (const item of requested) {
    const current = currentProducts.get(item.id);
    if (!current) return Response.json({ error: "Один із товарів більше не доступний. Онови каталог і спробуй ще раз." }, { status: 409 });
    if (current.stock < item.qty) return Response.json({ error: "Недостатня кількість товару «" + current.name.slice(0, 100) + "». Зміни кількість у кошику й спробуй ще раз." }, { status: 409 });
    const submitted = data.items.find(x => String(x.id) === item.id);
    const oldPrice = Number(submitted?.price);
    if (!Number.isFinite(oldPrice) || oldPrice !== current.price) {
      priceChanges.push({ id: current.id, name: current.name, oldPrice: Number.isFinite(oldPrice) ? oldPrice : null, newPrice: current.price, qty: item.qty });
    }
  }
  if (priceChanges.length) {
    return Response.json({ error: "Ціни деяких товарів змінилися. Підтверди нову вартість.", priceChanges }, { status: 409 });
  }
  // Claim the order number in D1 before sending to Telegram to prevent duplicate messages.
  const orderKey = "order:" + externalOrderId;
  try {
    const claim = await env.DB.prepare("INSERT OR IGNORE INTO catalog_meta (key,value,updated_at) VALUES (?, 'sending', CURRENT_TIMESTAMP)").bind(orderKey).run();
    if (!claim.meta || claim.meta.changes !== 1) {
      const previous = await env.DB.prepare("SELECT value FROM catalog_meta WHERE key = ?").bind(orderKey).first();
      if (previous?.value === "sent") return Response.json({ status: "ok", manual: true, orderNumber: externalOrderId, message: "Це замовлення вже отримано магазином." });
      return Response.json({ error: "Це замовлення вже обробляється. Не надсилай його повторно." }, { status: 409 });
    }
  } catch {
    return Response.json({ error: "Не вдалося захистити замовлення від дублювання. Спробуй пізніше." }, { status: 503 });
  }
  const items = requested.map(item => {
    const current = currentProducts.get(item.id);
    return { id: current.id, title: current.name, price: current.price, qty: item.qty };
  });
  const total = items.reduce((sum, item) => sum + item.price * item.qty, 0);
  // Manual fulfillment mode: never sends an order to the supplier API.
  // The order is validated against the live feed and delivered to the shop owner Telegram.
  const lines = items.map((item, i) => String(i + 1) + ". " + htmlEscape(item.title) + " (код " + htmlEscape(item.id) + ") — " + item.price.toLocaleString("uk-UA") + " грн × " + item.qty + " = " + (item.price * item.qty).toLocaleString("uk-UA") + " грн");
  const message = [
    "<b>НОВЕ ЗАМОВЛЕННЯ — ВАРТО</b>",
    "<b>Статус:</b> очікує ручного підтвердження та оформлення в DROPS",
    "<b>Номер:</b> " + htmlEscape(externalOrderId),
    "",
    "<b>Покупець:</b> " + htmlEscape(name),
    "<b>Телефон:</b> " + htmlEscape(phone),
    "<b>Доставка:</b> " + htmlEscape((deliveryService === "np" ? "Нова пошта" : "Укрпошта") + ", " + city + ", " + warehouse),
    comment ? "<b>Коментар:</b> " + htmlEscape(comment) : "",
    "",
    "<b>Товари:</b>",
    ...lines,
    "",
    "<b>Разом:</b> " + total.toLocaleString("uk-UA") + " грн",
    "",
    "<i>Постачальнику автоматично НЕ відправлено. Перевір і створи замовлення вручну в кабінеті DROPS.</i>"
  ].filter(Boolean).join("\n").slice(0, 3900);
  try {
    const telegramResponse = await fetch("https://api.telegram.org/bot" + env.TELEGRAM_BOT_TOKEN + "/sendMessage", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ chat_id: "1438661675", text: message, parse_mode: "HTML", disable_web_page_preview: true })
    });
    const telegramResult = await telegramResponse.json();
    if (!telegramResponse.ok || telegramResult.ok !== true) {
      await env.DB.prepare("DELETE FROM catalog_meta WHERE key = ? AND value = 'sending'").bind(orderKey).run();
      return Response.json({ error: "Не вдалося надіслати замовлення в Telegram. Спробуй ще раз або зв’яжися з магазином." }, { status: 502 });
    }
  } catch {
    return Response.json({ error: "Telegram тимчасово недоступний. Замовлення не прийняте — спробуй ще раз." }, { status: 502 });
  }
  await env.DB.prepare("UPDATE catalog_meta SET value = 'sent', updated_at = CURRENT_TIMESTAMP WHERE key = ?").bind(orderKey).run();
  return Response.json({ status: "ok", manual: true, orderNumber: externalOrderId, message: "Замовлення отримано магазином. Ми зв’яжемося для підтвердження." });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/api/health") return Response.json({ status: "ok", worker: "varto-shop", message: "Worker працює." });
    if (url.pathname === "/api/config-check") return Response.json({ status: "ok", telegramConfigured: Boolean(env.TELEGRAM_BOT_TOKEN), dropsConfigured: Boolean(env.DROPS_API_TOKEN) });
    if (url.pathname === "/api/ready-check") {
      const checks = { orderMode: "manual_telegram", supplierApiCallsEnabled: false, telegramConfigured: Boolean(env.TELEGRAM_BOT_TOKEN), databaseConfigured: Boolean(env.DB) };
      let databaseReady = false, productCount = null, importStatus = null, importCursor = null, databaseError = null;
      if (env.DB) {
        try {
          const [countRow, statusRow, cursorRow] = await Promise.all([
            env.DB.prepare("SELECT COUNT(*) AS count FROM products").first(),
            env.DB.prepare("SELECT value FROM catalog_meta WHERE key = ?").bind("import_status").first(),
            env.DB.prepare("SELECT value FROM catalog_meta WHERE key = ?").bind("import_cursor").first()
          ]);
          databaseReady = true;
          productCount = Number(countRow?.count || 0);
          importStatus = statusRow?.value || "not_started";
          importCursor = Number(cursorRow?.value || 0);
        } catch (error) {
          databaseError = String(error?.message || error);
        }
      }
      let telegramReady = false;
      if (env.TELEGRAM_BOT_TOKEN) {
        try {
          const tg = await fetch("https://api.telegram.org/bot" + env.TELEGRAM_BOT_TOKEN + "/getMe");
          const body = await tg.json();
          telegramReady = tg.ok && body.ok === true;
        } catch {}
      }
      let feedReady = false;
      let feedStatus = null;
      try {
        const feed = await fetch(FEED_URL);
        feedStatus = feed.status;
        feedReady = feed.ok && Boolean(feed.body);
        await feed.body?.cancel().catch(() => {});
      } catch {}
      checks.databaseReady = databaseReady;
      checks.productCount = productCount;
      checks.importStatus = importStatus;
      checks.importCursor = importCursor;
      if (databaseError) checks.databaseError = databaseError;
      checks.telegramReady = telegramReady;
      checks.feedReady = feedReady;
      checks.feedHttpStatus = feedStatus;
      checks.readyForStorefront = databaseReady && feedReady;
      checks.readyToReceiveManualOrders = databaseReady && telegramReady && feedReady;
      return Response.json(checks, { headers: { "cache-control": "no-store" } });
    }
    if (url.pathname === "/api/products") return getProducts(url, env);
    if (url.pathname === "/api/catalog-import") {
      try {
        return await importCatalogBatch(request, env, url);
      } catch (error) {
        return Response.json({
          status: "error",
          stage: "uncaught_import_route",
          message: String(error?.message || error),
          errorName: String(error?.name || "Error"),
          details: String(error?.stack || "").slice(0, 1800)
        }, { status: 500, headers: { "cache-control": "no-store" } });
      }
    }
    if (url.pathname === "/api/order") return createOrder(request, env);
    if (url.pathname === "/api/feed-sample") {
      try {
        const response = await fetch(FEED_URL);
        if (!response.ok) return Response.json({ status: "error", stage: "supplier", httpStatus: response.status }, { status: 502 });
        const reader = response.body?.getReader();
        if (!reader) return Response.json({ status: "error", stage: "stream" }, { status: 502 });
        const decoder = new TextDecoder("utf-8");
        const feedContentType = response.headers.get("content-type");
        let xml = "", bytes = 0, offer = "";
        while (bytes < 12000000) {
          const part = await reader.read();
          if (part.done) break;
          bytes += part.value.byteLength;
          xml += decoder.decode(part.value, { stream: true });
          const startOffer = xml.indexOf("<offer ");
          if (startOffer !== -1) {
            const endOffer = xml.indexOf("</offer>", startOffer);
            if (endOffer !== -1) { offer = xml.slice(startOffer, endOffer + 8); break; }
          }
          if (xml.length > 200000) xml = xml.slice(-100000);
        }
        await reader.cancel().catch(() => {});
        const rawTag = name => {
          const match = offer.match(new RegExp("<" + name + ">([\s\\S]*?)</" + name + ">"));
          return match ? xmlText(match[1]) : null;
        };
        const codePoints = value => value === null ? null : [...value].slice(0, 45).map(ch => "U+" + ch.codePointAt(0).toString(16).toUpperCase().padStart(4, "0"));
        const pictures = [...offer.matchAll(/<picture>([\s\S]*?)<\/picture>/g)].map(m => xmlText(m[1]));
        return Response.json({
          status: offer ? "ok" : "not_found", bytesScanned: bytes, feedContentType,
          xmlDeclaration: (xml.match(/<\?xml[^>]*\?>/) || [])[0] || null,
          product: offer ? {
            rawNameCodePoints: codePoints(rawTag("name_ua")), repairedNameCodePoints: codePoints(rawTag("name_ua")),
            id: (offer.match(/<offer\s+id="([^"]+)"/) || [])[1] || null,
            name: rawTag("name"), nameUa: rawTag("name_ua"), price: rawTag("price"),
            currency: rawTag("currencyId"), categoryId: rawTag("categoryId"), vendor: rawTag("vendor"),
            stock: rawTag("stock_quantity"), status: rawTag("status"), pictures,
            descriptionUaAvailable: /<description_ua>/.test(offer)
          } : null,
          message: offer ? "Знайдено перший товар у XML." : "Перший товар не знайдено в межах 12 МБ."
        }, { headers: { "content-type": "application/json; charset=utf-8" } });
      } catch (error) {
        return Response.json({ status: "error", stage: "fetch", message: String(error?.message || error) }, { status: 500 });
      }
    }
    if (url.pathname === "/api/feed-product") {
      const wantedId = url.searchParams.get("id") || "";
      if (!wantedId) return Response.json({ status: "error", message: "Вкажи код товару в параметрі id." }, { status: 400 });
      try {
        const response = await fetch(FEED_URL);
        if (!response.ok || !response.body) return Response.json({ status: "error", stage: "supplier", httpStatus: response.status }, { status: 502 });
        const reader = response.body.getReader();
        const decoder = new TextDecoder("utf-8");
        let buffer = "", found = null, bytesScanned = 0;
        while (true) {
          const part = await reader.read();
          if (part.done) break;
          bytesScanned += part.value.byteLength;
          buffer += decoder.decode(part.value, { stream: true });
          while (true) {
            const start = buffer.search(/<offer\b/i);
            if (start === -1) { buffer = buffer.slice(-16); break; }
            if (start > 0) buffer = buffer.slice(start);
            const end = buffer.indexOf("</offer>");
            if (end === -1) break;
            const offer = buffer.slice(0, end + 8);
            buffer = buffer.slice(end + 8);
            const id = (offer.match(/<offer\b[^>]*\bid=["']([^"']+)["']/i) || [])[1] || "";
            if (id !== wantedId) continue;
            const tag = name => xmlTag(offer, name) || null;
            found = { id, name: tag("name_ua") || tag("name"), price: tag("price"), currency: tag("currencyId"), stock: tag("stock_quantity"), vendor: tag("vendor") };
            break;
          }
          if (found) break;
        }
        await reader.cancel().catch(() => {});
        return Response.json({ status: found ? "ok" : "not_found", bytesScanned, product: found, message: found ? "Знайдено товар у XML-фіді." : "Товар із таким кодом не знайдено." }, { headers: { "cache-control": "no-store" } });
      } catch (error) {
        return Response.json({ status: "error", message: String(error?.message || error) }, { status: 500 });
      }
    }
    if (url.pathname === "/api/feed-check") {
      try {
        const response = await fetch(FEED_URL);
        if (!response.ok) return Response.json({ status: "error", stage: "supplier", httpStatus: response.status }, { status: 502 });
        const reader = response.body?.getReader();
        if (!reader) return Response.json({ status: "error", stage: "stream", message: "DROPS не повернув потік даних." }, { status: 502 });
        const first = await reader.read();
        await reader.cancel().catch(() => {});
        const sample = first.value ? new TextDecoder().decode(first.value).slice(0, 4000) : "";
        return Response.json({ status: "ok", contentType: response.headers.get("content-type"), firstChunkBytes: first.value?.byteLength || 0, streamFinished: Boolean(first.done), sample });
      } catch (error) {
        return Response.json({ status: "error", stage: "fetch", message: String(error?.message || error) }, { status: 500 });
      }
    }
    return env.ASSETS.fetch(request);
  }
};
