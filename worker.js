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
  const search = String(url.searchParams.get("q") || "").trim().slice(0, 100).replace(/[\\%_]/g, ch => "\\" + ch);
  try {
    const where = category === "all" ? "stock > 0" : "stock > 0 AND category = ?";
    const searchClause = search ? " AND name LIKE ? ESCAPE '\\'" : "";
    const sql = "SELECT id, name, price, stock, category, category_name AS categoryName, category_path AS categoryPath, image, description, vendor FROM products WHERE " + where + searchClause + " ORDER BY name LIMIT ? OFFSET ?";
    const bindings = [];
    if (category !== "all") bindings.push(category);
    if (search) bindings.push("%" + search + "%");
    bindings.push(limit, offset);
    const query = env.DB.prepare(sql).bind(...bindings);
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
        // Skip the <offers> container and locate the first actual <offer ...> element.
        let firstOffer = buffer.indexOf("<offer");
        while (firstOffer !== -1) {
          const next = buffer.charCodeAt(firstOffer + 6);
          if (next === 32 || next === 9 || next === 10 || next === 13 || next === 62) break;
          firstOffer = buffer.indexOf("<offer", firstOffer + 6);
        }
        if (firstOffer === -1) continue;
        categories = readCategories(buffer.slice(0, firstOffer));
        buffer = buffer.slice(firstOffer);
        inOffers = true;
      }
      while (true) {
        // The feed is generated with <offer ...> and </offer>; indexOf is materially cheaper
        // than running a case-insensitive RegExp once per product while scanning old offsets.
        let first = buffer.indexOf("<offer");
        while (first !== -1) {
          const next = buffer.charCodeAt(first + 6);
          if (next === 32 || next === 9 || next === 10 || next === 13 || next === 62) break;
          first = buffer.indexOf("<offer", first + 6);
        }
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
  if (!env.DB) return Response.json({ error: "База замовлень тимчасово недоступна. Спробуй пізніше." }, { status: 503 });
  if (!String(request.headers.get("content-type") || "").toLowerCase().includes("application/json")) return Response.json({ error: "Непідтримуваний формат запиту." }, { status: 415 });
  const contentLength = Number(request.headers.get("content-length") || 0);
  if (contentLength > 32768) return Response.json({ error: "Занадто великий запит." }, { status: 413 });
  let data;
  try { data = await request.json(); } catch { return Response.json({ error: "Перевір дані замовлення." }, { status: 400 }); }
  if (!data || typeof data !== "object" || Array.isArray(data)) return Response.json({ error: "Некоректні дані замовлення." }, { status: 400 });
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
  const phoneDigits = phone.replace(/\D/g, "");
  if (name.split(" ").filter(Boolean).length < 2 || phoneDigits.length < 9 || phoneDigits.length > 15 || !["np", "ukrposhta"].includes(deliveryService) || city.length < 2 || warehouse.length < 2 || !/^VARTO-[A-Za-z0-9-]{10,80}$/.test(externalOrderId)) {
    return Response.json({ error: "Вкажи ім’я та прізвище, телефон, службу доставки, місто й відділення." }, { status: 400 });
  }
  if (!Array.isArray(data.items) || data.items.length < 1 || data.items.length > 20) {
    return Response.json({ error: "У замовленні має бути від 1 до 20 позицій." }, { status: 400 });
  }
  const requested = [];
  const uniqueIds = new Set();
  for (const item of data.items) {
    if (!item || typeof item !== "object" || Array.isArray(item)) return Response.json({ error: "Одна з позицій замовлення має некоректні дані." }, { status: 400 });
    const id = String(item.id || "").trim().slice(0, 80);
    const qty = Math.floor(Number(item.qty));
    if (!id || !Number.isInteger(qty) || qty < 1 || qty > 99 || uniqueIds.has(id)) {
      return Response.json({ error: "Одна з позицій замовлення має некоректні дані або повторюється." }, { status: 400 });
    }
    uniqueIds.add(id);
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
  // Telegram accepted the message; a failed status write must not report the order as failed.
  try { await env.DB.prepare("UPDATE catalog_meta SET value = 'sent', updated_at = CURRENT_TIMESTAMP WHERE key = ?").bind(orderKey).run(); } catch {}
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
    if (url.pathname === "/api/feed-range-check") {
      try {
        const probe = await fetch(FEED_URL, { headers: { Range: "bytes=0-0" } });
        const result = {
          status: probe.status,
          contentRange: probe.headers.get("content-range"),
          acceptRanges: probe.headers.get("accept-ranges"),
          contentLength: probe.headers.get("content-length"),
          contentType: probe.headers.get("content-type")
        };
        await probe.body?.cancel().catch(() => {});
        return Response.json(result, { headers: { "cache-control": "no-store" } });
      } catch (error) {
        return Response.json({ status: "error", message: String(error?.message || error) }, { status: 502 });
      }
    }
    if (url.pathname === "/api/catalog-import-batch") {
      if (request.method !== "POST") return Response.json({status:"error",message:"Method not allowed."},{status:405});
      if (!env.DB || !env.CATALOG_IMPORT_KEY) return Response.json({status:"error",message:"Import is not configured."},{status:503});
      const supplied = request.headers.get("x-catalog-import-key") || "";
      if (supplied !== env.CATALOG_IMPORT_KEY) return Response.json({status:"error",message:"Доступ до імпорту заборонено."},{status:403});
      const length = Number(request.headers.get("content-length") || 0);
      if (length > 180000) return Response.json({status:"error",message:"Партія завелика."},{status:413});
      let data;
      try { data = await request.json(); } catch { return Response.json({status:"error",message:"Некоректний JSON."},{status:400}); }
      if (!data || !Array.isArray(data.products) || data.products.length > 50) return Response.json({status:"error",message:"Партія має містити до 50 товарів."},{status:400});
      const offset = Math.max(0, Math.floor(Number(data.offset) || 0));
      const nextOffset = Math.max(0, Math.floor(Number(data.nextOffset) || 0));
      if (nextOffset <= offset || nextOffset - offset > 500) return Response.json({status:"error",message:"Некоректний курсор партії."},{status:400});
      const saved = await env.DB.prepare("SELECT value FROM catalog_meta WHERE key = ?").bind("import_cursor").first();
      const current = Math.max(0, Number(saved?.value) || 0);
      if (offset !== current) return Response.json({status:"error",message:"Курсор змінився. Партію не записано.",currentCursor:current},{status:409});
      const clean = [];
      for (const p of data.products) {
        if (!p || typeof p !== "object") return Response.json({status:"error",message:"Некоректний товар у партії."},{status:400});
        const item = {
          id:String(p.id || "").slice(0,80), name:String(p.name || "").slice(0,500),
          price:Number(p.price), stock:Math.max(0,Math.floor(Number(p.stock)||0)),
          category:String(p.category || "daily").slice(0,40), categoryName:String(p.categoryName || "").slice(0,200),
          categoryPath:String(p.categoryPath || "").slice(0,500), image:String(p.image || "").slice(0,2000),
          description:String(p.description || "").slice(0,220), vendor:String(p.vendor || "").slice(0,200)
        };
        if (!item.id || !item.name || !Number.isFinite(item.price) || item.price <= 0) return Response.json({status:"error",message:"Товар має некоректний ID, назву або ціну."},{status:400});
        clean.push(item);
      }
      const statements = clean.map(p => env.DB.prepare(
        "INSERT INTO products (id,name,price,stock,category,category_name,category_path,image,description,vendor,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,CURRENT_TIMESTAMP) ON CONFLICT(id) DO UPDATE SET name=excluded.name,price=excluded.price,stock=excluded.stock,category=excluded.category,category_name=excluded.category_name,category_path=excluded.category_path,image=excluded.image,description=excluded.description,vendor=excluded.vendor,updated_at=CURRENT_TIMESTAMP"
      ).bind(p.id,p.name,p.price,p.stock,p.category,p.categoryName,p.categoryPath,p.image,p.description,p.vendor));
      if (statements.length) await env.DB.batch(statements);
      await env.DB.prepare("INSERT INTO catalog_meta (key,value,updated_at) VALUES ('import_cursor',?,CURRENT_TIMESTAMP) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=CURRENT_TIMESTAMP").bind(String(nextOffset)).run();
      await env.DB.prepare("INSERT INTO catalog_meta (key,value,updated_at) VALUES ('import_status',?,CURRENT_TIMESTAMP) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=CURRENT_TIMESTAMP").bind(data.complete === true ? "complete" : "in_progress").run();
      return Response.json({status:"ok", imported:clean.length, nextOffset, complete:data.complete === true},{headers:{"cache-control":"no-store"}});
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
    return env.ASSETS.fetch(request);
  }
};
