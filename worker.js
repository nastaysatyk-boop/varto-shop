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
function shopCategory(categoryName, productName) {
  const s = (categoryName + " " + productName).toLocaleLowerCase("uk");
  if (/одяг|взут|одежд|обув|сумк/.test(s)) return "clothes";
  if (/дит|детск|іграш|игруш|школ/.test(s)) return "kids";
  if (/авто|автомоб|парктрон/.test(s)) return "auto";
  if (/крас|космет|догляд|уход|парф|манікюр|волос/.test(s)) return "beauty";
  if (/технік|електрон|гаджет|телефон|комп'ют|компьют|заряд|навуш/.test(s)) return "tech";
  if (/тварин|животн|питом|зоотовар|корм/.test(s)) return "pets";
  if (/інструмент|инструмент|будів|строител|ремонт/.test(s)) return "tools";
  if (/дім|дом|кух|посуд|інтер|интер|мебл|побут/.test(s)) return "home";
  return "daily";
}
function parseOffer(offer, categories) {
  const id = (offer.match(/<offer\b[^>]*\bid=["']([^"']+)["']/i) || [])[1] || "";
  const name = xmlTag(offer, "name_ua") || xmlTag(offer, "name");
  const price = Number(xmlTag(offer, "price").replace(",", "."));
  const stockText = xmlTag(offer, "stock_quantity") || "0";
  const stock = Math.max(0, Number(stockText.replace(/[^0-9.-]/g, "")) || 0);
  const categoryId = xmlTag(offer, "categoryId");
  const categoryName = categories[categoryId] || "";
  const picture = [...offer.matchAll(/<picture>([\s\S]*?)<\/picture>/gi)].map(m => xmlText(m[1]))[0] || "";
  const description = xmlTag(offer, "description_ua") || xmlTag(offer, "description");
  const cleanDescription = description.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").slice(0, 220);
  if (!id || !name || !Number.isFinite(price) || price <= 0) return null;
  return { id, name, price, stock, category: shopCategory(categoryName, name), categoryName, image: picture, description: cleanDescription, vendor: xmlTag(offer, "vendor") };
}
async function getProducts(url) {
  const offset = Math.max(0, Math.min(1000000, Number(url.searchParams.get("offset")) || 0));
  const limit = Math.max(1, Math.min(48, Number(url.searchParams.get("limit")) || 24));
  const filterCategory = url.searchParams.get("category") || "all";
  const response = await fetch(FEED_URL);
  if (!response.ok) return Response.json({ status: "error", message: "Постачальник тимчасово недоступний.", httpStatus: response.status }, { status: 502 });
  const reader = response.body?.getReader();
  if (!reader) return Response.json({ status: "error", message: "Не вдалося прочитати XML-потік." }, { status: 502 });
  const decoder = new TextDecoder("utf-8");
  let buffer = "", categories = {}, inOffers = false, offerIndex = 0, bytesScanned = 0;
  const products = [];
  try {
    while (true) {
      const part = await reader.read();
      if (part.done) break;
      bytesScanned += part.value.byteLength;
      buffer += decoder.decode(part.value, { stream: true });
      if (!inOffers) {
        const firstOffer = buffer.search(/<offer\b/i);
        if (firstOffer === -1) continue;
        const prefix = buffer.slice(0, firstOffer);
        for (const m of prefix.matchAll(/<category\b[^>]*\bid=["']([^"']+)["'][^>]*>([\s\S]*?)<\/category>/gi)) categories[m[1]] = xmlText(m[2]);
        buffer = buffer.slice(firstOffer);
        inOffers = true;
      }
      while (true) {
        const start = buffer.search(/<offer\b/i);
        if (start === -1) {
          buffer = buffer.slice(-16);
          break;
        }
        if (start > 0) buffer = buffer.slice(start);
        const end = buffer.indexOf("</offer>");
        if (end === -1) break;
        const offer = buffer.slice(0, end + 8);
        buffer = buffer.slice(end + 8);
        const parsed = parseOffer(offer, categories);
        if (offerIndex >= offset && parsed && (filterCategory === "all" || parsed.category === filterCategory)) products.push(parsed);
        offerIndex++;
        if (products.length >= limit) {
          await reader.cancel().catch(() => {});
          return Response.json({ status: "ok", products, offset, nextOffset: offerIndex, hasMore: true, scannedOffers: offerIndex, bytesScanned });
        }
      }
    }
    await reader.cancel().catch(() => {});
    return Response.json({ status: "ok", products, offset, nextOffset: offerIndex, hasMore: false, scannedOffers: offerIndex, bytesScanned });
  } catch (error) {
    await reader.cancel().catch(() => {});
    return Response.json({ status: "error", message: String(error?.message || error), bytesScanned }, { status: 500 });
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
        for (const m of prefix.matchAll(/<category\b[^>]*\bid=["']([^"']+)["'][^>]*>([\s\S]*?)<\/category>/gi)) categories[m[1]] = xmlText(m[2]);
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
  if (!env.DROPS_API_TOKEN) return Response.json({ error: "Тестовий API DROPS ще не підключено." }, { status: 503 });
  let data;
  try { data = await request.json(); } catch { return Response.json({ error: "Перевір дані замовлення." }, { status: 400 }); }
  const name = String(data.name || "").trim().replace(/\s+/g, " ").slice(0, 100);
  const phone = String(data.phone || "").trim().slice(0, 40);
  const deliveryService = String(data.delivery_service || "").trim();
  const city = String(data.city || "").trim().slice(0, 120);
  const warehouse = String(data.warehouse || "").trim().slice(0, 180);
  const comment = String(data.comment || "").trim().slice(0, 500);
  const externalOrderId = String(data.external_order_id || "").trim().slice(0, 100);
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
  const items = requested.map(item => {
    const current = currentProducts.get(item.id);
    return { id: current.id, title: current.name, price: current.price, qty: item.qty };
  });
  const total = items.reduce((sum, item) => sum + item.price * item.qty, 0);
  // DROPS LP-CRM-compatible endpoint. The user's API key is configured in sandbox mode.
  // Send both the legacy single-product fields and the documented products array for multi-item carts.
  const lpProducts = items.map(item => ({
    product_id: item.id,
    price: item.price,
    count: item.qty
  }));
  const dropsPayload = new URLSearchParams();
  dropsPayload.set("key", env.DROPS_API_TOKEN);
  dropsPayload.set("name", name);
  dropsPayload.set("phone", phone);
  dropsPayload.set("delivery", deliveryService === "np" ? "1" : "2");
  dropsPayload.set("city", city);
  dropsPayload.set("warehouse", warehouse);
  dropsPayload.set("product_id", String(items[0].id));
  dropsPayload.set("price", String(items[0].price));
  dropsPayload.set("count", String(items[0].qty));
  dropsPayload.set("products", JSON.stringify(lpProducts));
  dropsPayload.set("payment", "1");
  dropsPayload.set("comment", comment);
  dropsPayload.set("external_order_id", externalOrderId);
  let dropsResult;
  try {
    const dropsResponse = await fetch("https://drops.in.ua/api/v1/client/lpcrm/addNewOrder.html", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8" },
      body: dropsPayload.toString()
    });
    const dropsRawBody = await dropsResponse.text();
    try { dropsResult = JSON.parse(dropsRawBody); } catch { dropsResult = { raw: dropsRawBody.slice(0, 500) }; }
    const apiStatus = String(dropsResult.status || dropsResult.result || "").toLowerCase();
    const accepted = dropsResponse.ok && (
      apiStatus === "success" || apiStatus === "ok" ||
      dropsResult.success === true
    );
    if (!accepted) {
      const apiMessage = String(dropsResult.message || dropsResult.error || dropsResult.errors?.[0]?.message || dropsResult.raw || "API не повернув пояснення").slice(0, 500);
      return Response.json({
        error: "DROPS не прийняв замовлення. Замовлення не підтверджене.",
        dropsHttpStatus: dropsResponse.status,
        dropsApiStatus: apiStatus || null,
        dropsReason: apiMessage
      }, { status: 502 });
    }
    if (dropsResult.is_test === false) {
      const warning = [
        "<b>УВАГА: DROPS ПОВЕРНУВ НЕ ТЕСТОВИЙ СТАТУС</b>",
        dropsResult.order_id ? "<b>Номер DROPS:</b> " + htmlEscape(dropsResult.order_id) : "",
        "Не повторюй це замовлення. Перевір його статус у кабінеті DROPS."
      ].filter(Boolean).join("\n");
      await fetch("https://api.telegram.org/bot" + env.TELEGRAM_BOT_TOKEN + "/sendMessage", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ chat_id: "1438661675", text: warning, parse_mode: "HTML", disable_web_page_preview: true })
      }).catch(() => {});
      return Response.json({
        error: "DROPS повернув нетестовий статус. Не повторюй замовлення; перевір його в кабінеті.",
        dropsOrderId: dropsResult.order_id ?? null,
        isTest: false
      }, { status: 502 });
    }
  } catch {
    return Response.json({ error: "Не вдалося зв’язатися з API DROPS. Перевір стан замовлення в кабінеті перед повторною спробою." }, { status: 502 });
  }
  const lines = items.map((item, i) => `${i + 1}. ${htmlEscape(item.title)} (артикул ${htmlEscape(item.id)}) — ${item.price.toLocaleString("uk-UA")} грн × ${item.qty} = ${(item.price * item.qty).toLocaleString("uk-UA")} грн`);
  const testLabel = dropsResult.is_test === true ? "ТЕСТОВЕ ЗАМОВЛЕННЯ" : dropsResult.is_test === false ? "ЗАМОВЛЕННЯ DROPS" : "ЗАМОВЛЕННЯ DROPS (режим уточнюється)";
  const message = [
    "<b>" + testLabel + " — ВАРТО</b>",
    dropsResult.order_id ? "<b>Номер DROPS:</b> " + htmlEscape(dropsResult.order_id) : "",
    "",
    "<b>Покупець:</b> " + htmlEscape(name),
    "<b>Телефон:</b> " + htmlEscape(phone),
    "<b>Доставка:</b> " + htmlEscape(city + ", " + warehouse),
    comment ? "<b>Коментар:</b> " + htmlEscape(comment) : "",
    "",
    "<b>Товари:</b>",
    ...lines,
    "",
    "<b>Разом:</b> " + total.toLocaleString("uk-UA") + " грн",
    "",
    "<i>Замовлення передано в DROPS через API.</i>"
  ].filter(Boolean).join("\n").slice(0, 3900);
  try {
    await fetch("https://api.telegram.org/bot" + env.TELEGRAM_BOT_TOKEN + "/sendMessage", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ chat_id: "1438661675", text: message, parse_mode: "HTML", disable_web_page_preview: true })
    });
  } catch {}
  return Response.json({
    status: "ok",
    message: "Замовлення передано в DROPS.",
    dropsOrderId: dropsResult.order_id ?? null,
    isTest: dropsResult.is_test === true
  });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/api/health") return Response.json({ status: "ok", worker: "varto-shop", message: "Worker працює." });
    if (url.pathname === "/api/config-check") return Response.json({ status: "ok", telegramConfigured: Boolean(env.TELEGRAM_BOT_TOKEN), dropsConfigured: Boolean(env.DROPS_API_TOKEN) });
    if (url.pathname === "/api/products") return getProducts(url);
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
