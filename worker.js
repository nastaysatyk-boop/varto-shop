const FEED_URL = "https://drops.in.ua/feed/235563f1cc070d84/all/prom.xml";
const TELEGRAM_OWNER_CHAT_ID = "1438661675";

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
  const picture = JSON.stringify([...new Set([...offer.matchAll(/<picture>([\s\S]*?)<\/picture>/gi)].map(m => xmlText(m[1])).filter(value => /^https:\/\//i.test(value)))]);
  const description = xmlTag(offer, "description_ua") || xmlTag(offer, "description");
  const cleanDescription = description.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
  if (!id || !name || !Number.isFinite(price) || price <= 0) return null;
  return { id, name, price, stock, category: shopCategory(categoryPath, name), categoryName, categoryPath, image: picture, description: cleanDescription, vendor: xmlTag(offer, "vendor") };
}
async function cachedApiResponse(request, ttlSeconds, loader) {
  const cache = caches.default;
  const key = new Request(request.url, { method: "GET" });
  try {
    const cached = await cache.match(key);
    if (cached) return cached;
  } catch {}
  const response = await loader();
  if (!response.ok) return response;
  const headers = new Headers(response.headers);
  headers.set("cache-control", "public, max-age=" + ttlSeconds);
  const cacheable = new Response(response.body, { status: response.status, statusText: response.statusText, headers });
  try { await cache.put(key, cacheable.clone()); } catch {}
  return cacheable;
}

async function getCategories(env) {
  if (!env.DB) return Response.json({status:"error",message:"База каталогу не підключена."},{status:503});
  try {
    const result = await env.DB.prepare("SELECT COALESCE(NULLIF(category_path,''),'Без категорії') AS path, COALESCE(NULLIF(category_name,''),'Без категорії') AS name, COUNT(*) AS count FROM products WHERE stock > 0 GROUP BY COALESCE(NULLIF(category_path,''),'Без категорії'), COALESCE(NULLIF(category_name,''),'Без категорії')").all();
    const tree = new Map();
    for (const row of result.results || []) {
      const path = String(row.path || "Без категорії").trim() || "Без категорії";
      const count = Number(row.count || 0);
      if (path === "Без категорії") {
        tree.set(path, (tree.get(path) || 0) + count);
        continue;
      }
      const parts = path.split(" / ").filter(Boolean);
      for (let i = 1; i <= parts.length; i++) {
        const parentPath = parts.slice(0, i).join(" / ");
        tree.set(parentPath, (tree.get(parentPath) || 0) + count);
      }
    }
    const categories = [...tree.entries()].map(([path,count]) => ({
      path, name:path.split(" / ").filter(Boolean).at(-1) || path, count
    })).sort((a,b)=>a.path.localeCompare(b.path,"uk"));
    return Response.json({ status: "ok", categories, total: categories.reduce((sum, item) => sum + item.count, 0) }, { headers: { "cache-control": "public, max-age=60" } });
  } catch(error) {
    return Response.json({status:"error",message:"Не вдалося завантажити категорії: "+String(error?.message||error)},{status:500});
  }
}
async function getProducts(url, env) {
  if (!env.DB) return Response.json({ status: "error", message: "База каталогу не підключена." }, { status: 503 });
  const offset = Math.max(0, Math.min(1000000, Number(url.searchParams.get("offset")) || 0));
  const limit = Math.max(1, Math.min(48, Number(url.searchParams.get("limit")) || 24));
  const category = url.searchParams.get("category") || "all";
  const categoryPath = String(url.searchParams.get("categoryPath") || "").trim().slice(0,500);
  const search = String(url.searchParams.get("q") || "").trim().slice(0, 100).replace(/[\\%_]/g, ch => "\\" + ch);
  try {
    let where = "stock > 0";
    const bindings = [];
    if (categoryPath === "Без категорії") {
      where += " AND (category_path = '' OR category_path IS NULL)";
    } else if (categoryPath) {
      // Use an indexed lexical prefix range instead of LIKE to avoid SQLite pattern complexity.
      const childPrefix = categoryPath + " / ";
      where += " AND (category_path = ? OR (category_path >= ? AND category_path < ?))";
      bindings.push(categoryPath, childPrefix, childPrefix + String.fromCodePoint(0x10FFFF));
    } else if (category !== "all") {
      where += " AND category = ?";
      bindings.push(category);
    }
    if (search) { where += " AND instr(lower(name), lower(?)) > 0"; bindings.push(search); }
    const sql = "SELECT id, name, price, stock, category, category_name AS categoryName, category_path AS categoryPath, CASE WHEN json_valid(image) THEN json_extract(image, '$[0]') ELSE image END AS image, vendor FROM products WHERE " + where + " ORDER BY name, id LIMIT ? OFFSET ?";
    bindings.push(limit, offset);
    const result = await env.DB.prepare(sql).bind(...bindings).all();
    const products = (result.results || []).map(product => { let image=""; try { const parsed=JSON.parse(product.image || "[]"); image=Array.isArray(parsed)?(parsed[0]||""):(product.image||""); } catch { image=product.image||""; } return {...product,image}; });
    return Response.json({ status: "ok", products, offset, nextOffset: offset + products.length, hasMore: products.length === limit, source: "d1" }, { headers: { "cache-control": "public, max-age=60" } });
  } catch (error) {
    return Response.json({ status: "error", message: "Помилка читання каталогу: " + String(error?.message || error) }, { status: 500 });
  }
}
async function getProductDetail(url, env) {
  if (!env.DB) return Response.json({status:"error",message:"База каталогу не підключена."},{status:503});
  const id = String(url.searchParams.get("id") || "").slice(0,100);
  if (!id) return Response.json({status:"error",message:"Не вказано товар."},{status:400});
  try {
    const product = await env.DB.prepare("SELECT id,name,price,stock,category,category_name AS categoryName,category_path AS categoryPath,image,description,vendor FROM products WHERE id = ? AND stock > 0 LIMIT 1").bind(id).first();
    if (!product) return Response.json({status:"error",message:"Товар не знайдено або його немає в наявності."},{status:404});
    let images=[]; try { const parsed=JSON.parse(product.image||"[]"); images=Array.isArray(parsed)?parsed:[]; } catch { if(product.image) images=[product.image]; }
    return Response.json({status:"ok",product:{...product,images,image:images[0]||""}},{headers:{"cache-control":"public, max-age=60"}});
  } catch(error) { return Response.json({status:"error",message:"Помилка читання товару: "+String(error?.message||error)},{status:500}); }
}

function xmlEscape(value) {
  // XML 1.0 permits only the listed scalar ranges; Unicode plane-ending
  // noncharacters (FFFE/FFFF) are excluded even in supplementary planes.
  const safe = Array.from(String(value ?? "")).filter(ch => {
    const cp = ch.codePointAt(0);
    const valid = cp === 0x09 || cp === 0x0A || cp === 0x0D ||
      (cp >= 0x20 && cp <= 0xD7FF) ||
      (cp >= 0xE000 && cp <= 0xFFFD) ||
      (cp >= 0x10000 && cp <= 0x10FFFF);
    return valid && (cp & 0xFFFF) !== 0xFFFE && (cp & 0xFFFF) !== 0xFFFF;
  }).join("");
  return safe.replace(/[&<>"']/g, ch => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&apos;"}[ch]));
}
function productImages(value) {
  try {
    const parsed = JSON.parse(String(value || "[]"));
    return Array.isArray(parsed) ? parsed.filter(x => typeof x === "string" && /^https:\/\//i.test(x)) : [];
  } catch {
    return /^https:\/\//i.test(String(value || "")) ? [String(value)] : [];
  }
}

function merchantBrand(value) {
  const brand = String(value || "").trim().replace(/\s+/g, " ");
  if (!brand) return "";
  // Supplier feed may put a wholesaler, trading company, or placeholder in <vendor>.
  // Do not send these values to Google as product brands.
  const placeholders = new Set(["brand", "drapp", "digital", "yiwu"]);
  if (placeholders.has(brand.toLocaleLowerCase("en"))) return "";
  return brand.slice(0, 70);
}
function merchantImageUrl(value, width = 800) {
  // Keep the supplier's original HTTPS image URL in Merchant Center.
  // Proxying supplier images through this Worker caused Google image fetch failures.
  const source = String(value || "").trim();
  try {
    const parsed = new URL(source);
    if (parsed.protocol !== "https:") return "";
    if (parsed.hostname === "drops.in.ua" && !parsed.pathname.startsWith("/img/p/")) return "";
    return parsed.href;
  } catch {
    return "";
  }
}
async function merchantImageResponse(url, method = "GET") {
  const raw = String(url.searchParams.get("src") || "");
  let source;
  try { source = new URL(raw); } catch { return new Response("Invalid image source", { status: 400 }); }
  if (source.protocol !== "https:" || source.hostname !== "drops.in.ua" || !source.pathname.startsWith("/img/p/")) {
    return new Response("Image source is not allowed", { status: 403 });
  }
  const width = Math.max(240, Math.min(1600, Math.round(Number(url.searchParams.get("w")) || 800)));
  const cacheKey = new Request("https://divine-hat-e7ac.varto-shop.workers.dev/merchant-image?src=" + encodeURIComponent(source.href) + "&w=" + width, { method: "GET" });
  const cache = caches.default;
  try {
    const cached = await cache.match(cacheKey);
    if (cached) return method === "HEAD" ? new Response(null, { status: cached.status, headers: cached.headers }) : cached;
  } catch {}
  const requestHeaders = {
    "accept": "image/avif,image/webp,image/apng,image/*,*/*;q=0.8",
    "user-agent": "Mozilla/5.0 (compatible; VARTO-Image-Fetch/1.0)",
    "referer": "https://drops.in.ua/"
  };
  let upstream;
  try {
    upstream = await fetch(source.href, {
      headers: requestHeaders,
      redirect: "follow",
      cf: { image: { width, fit: "scale-down", quality: 78, format: "auto" } },
      signal: AbortSignal.timeout(15000)
    });
  } catch {
    try {
      upstream = await fetch(source.href, {
        headers: requestHeaders,
        redirect: "follow",
        signal: AbortSignal.timeout(15000)
      });
    } catch {
      return new Response("Supplier image could not be reached", { status: 502, headers: { "cache-control": "no-store" } });
    }
  }
  if (!upstream.ok || upstream.status >= 300) {
    await upstream.body?.cancel().catch(() => {});
    return new Response("Supplier image unavailable", { status: 502, headers: { "cache-control": "no-store" } });
  }
  const contentType = String(upstream.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
  const contentLength = Number(upstream.headers.get("content-length") || 0);
  if (!contentType.startsWith("image/") || (contentLength > 0 && contentLength > 15 * 1024 * 1024)) {
    await upstream.body?.cancel().catch(() => {});
    return new Response("Supplier returned an unsupported image", { status: 415, headers: { "cache-control": "no-store" } });
  }
  const headers = new Headers({
    "content-type": contentType,
    "cache-control": "public, max-age=86400, s-maxage=604800",
    "x-content-type-options": "nosniff",
    "access-control-allow-origin": "*"
  });
  if (contentLength > 0) headers.set("content-length", String(contentLength));
  const response = new Response(upstream.body, { status: 200, headers });
  try { await cache.put(cacheKey, response.clone()); } catch {}
  return method === "HEAD" ? new Response(null, { status: 200, headers }) : response;
}

function productDescription(value, name) {
  const clean = String(value || "").replace(/<[^>]*>/g, " ").replace(/&nbsp;/gi, " ").replace(/\s+/g, " ").trim();
  return (clean || ("Товар «" + name + "» в інтернет-магазині ВАРТО. Перед замовленням ми підтвердимо наявність і вартість.")).slice(0, 4500);
}
async function productFeedResponse(request, env) {
  if (!env.DB) return new Response("Catalog database unavailable", {status:503});
  const encoder = new TextEncoder();
  async function* xmlParts() {
    yield '<?xml version="1.0" encoding="UTF-8"?>\n<rss version="2.0" xmlns:g="http://base.google.com/ns/1.0"><channel><title>ВАРТО</title><link>https://divine-hat-e7ac.varto-shop.workers.dev/</link><description>Товари інтернет-магазину ВАРТО</description>\n';
    let cursor = 0;
    while (true) {
      const result = await env.DB.prepare("SELECT p.rowid AS feed_rowid,p.id,p.name,p.price,p.stock,p.image,p.description,p.vendor,p.category_path FROM products p WHERE p.stock > 0 AND p.price > 0 AND p.rowid > ? AND NOT EXISTS (SELECT 1 FROM merchant_feed_exclusions ex WHERE ex.product_id = p.id) ORDER BY p.rowid LIMIT 250").bind(cursor).all();
      const rows = result.results || [];
      if (!rows.length) break;
      let chunk = "";
      for (const p of rows) {
        cursor = Number(p.feed_rowid);
        const id = String(p.id || "").trim();
        const name = String(p.name || "").trim();
        const price = Number(p.price);
        const images = productImages(p.image);
        if (!id || !name || !Number.isFinite(price) || price <= 0 || !images.length) continue;
        const link = "https://divine-hat-e7ac.varto-shop.workers.dev/product/" + encodeURIComponent(id);
        const description = productDescription(p.description, name);
        chunk += "<item><g:id>" + xmlEscape(id) + "</g:id><g:title>" + xmlEscape(name.slice(0,150)) + "</g:title><g:description>" + xmlEscape(description) + "</g:description><g:link>" + xmlEscape(link) + "</g:link><g:image_link>" + xmlEscape(merchantImageUrl(images[0])) + "</g:image_link>";
        for (const extra of images.slice(1,10)) chunk += "<g:additional_image_link>" + xmlEscape(merchantImageUrl(extra)) + "</g:additional_image_link>";
        chunk += "<g:availability>in_stock</g:availability><g:price>" + price.toFixed(2) + " UAH</g:price><g:condition>new</g:condition>";
        const brand = merchantBrand(p.vendor);
        if (brand) chunk += "<g:brand>" + xmlEscape(brand) + "</g:brand>";
        if (String(p.category_path || "").trim()) chunk += "<g:product_type>" + xmlEscape(String(p.category_path).slice(0,750)) + "</g:product_type>";
        chunk += "</item>\n";
      }
      if (chunk) yield chunk;
    }
    yield "</channel></rss>\n";
  }
  const iterator = xmlParts();
  const stream = new ReadableStream({
    async pull(controller) {
      try {
        const part = await iterator.next();
        if (part.done) {
          controller.close();
          return;
        }
        controller.enqueue(encoder.encode(part.value));
      } catch (error) {
        controller.error(error);
      }
    },
    async cancel() {
      if (iterator.return) await iterator.return();
    }
  });
  return new Response(stream, {headers:{"content-type":"application/xml; charset=utf-8","cache-control":"no-store, no-transform","x-content-type-options":"nosniff"}});
}

async function sitemapResponse(url, env) {
  if (!env.DB) return new Response("Catalog unavailable", { status: 503 });
  const base = "https://divine-hat-e7ac.varto-shop.workers.dev";
  const pageSize = 45000;
  const pageMatch = url.pathname.match(/^\/sitemap-products-(\d+)\.xml$/);
  if (url.pathname === "/sitemap.xml") {
    const row = await env.DB.prepare("SELECT COUNT(*) AS count FROM products WHERE stock > 0").first();
    const count = Math.max(0, Number(row?.count || 0));
    const pages = Math.max(1, Math.ceil(count / pageSize));
    let xml = '<?xml version="1.0" encoding="UTF-8"?>\n<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n';
    for (let i = 1; i <= pages; i++) xml += "<sitemap><loc>" + base + "/sitemap-products-" + i + ".xml</loc></sitemap>\n";
    xml += "</sitemapindex>";
    return new Response(xml, { headers: { "content-type": "application/xml; charset=utf-8", "cache-control": "public, max-age=3600" } });
  }
  if (!pageMatch) return new Response("Not found", { status: 404 });
  const page = Number(pageMatch[1]);
  if (!Number.isSafeInteger(page) || page < 1 || page > 100) return new Response("Not found", { status: 404 });
  const offset = (page - 1) * pageSize;
  const result = await env.DB.prepare("SELECT id FROM products WHERE stock > 0 ORDER BY rowid LIMIT ? OFFSET ?").bind(pageSize, offset).all();
  const rows = result.results || [];
  if (!rows.length) return new Response("Not found", { status: 404 });
  let xml = '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n';
  for (const row of rows) {
    const loc = base + "/product/" + encodeURIComponent(String(row.id));
    xml += "<url><loc>" + xmlEscape(loc) + "</loc></url>\n";
  }
  xml += "</urlset>";
  return new Response(xml, { headers: { "content-type": "application/xml; charset=utf-8", "cache-control": "public, max-age=3600" } });
}
async function productLandingResponse(id, env) {
  if (!env.DB) return new Response("Каталог тимчасово недоступний.", {status:503});
  let p;
  try {
    p = await env.DB.prepare("SELECT id,name,price,stock,image,description,vendor,category_path FROM products WHERE id = ? AND stock > 0 LIMIT 1").bind(id).first();
  } catch (error) {
    return new Response("Не вдалося завантажити товар.", {status:503});
  }
  if (!p) return new Response("Товар не знайдено або його немає в наявності. <a href=\"/\">До магазину ВАРТО</a>", {status:404,headers:{"content-type":"text/html; charset=utf-8"}});
  const name = String(p.name || "Товар ВАРТО");
  const rawDescription = productDescription(p.description, name);
  const metaDescription = ("Купити " + name + " у ВАРТО. " + rawDescription).replace(/\s+/g, " ").slice(0, 155).trim();
  const description = rawDescription;
  const images = productImages(p.image);
  const image = images[0] || "";
  const url = "https://divine-hat-e7ac.varto-shop.workers.dev/product/" + encodeURIComponent(String(p.id));
  const price = Number(p.price);
  const imageUrls = images.map(src => merchantImageUrl(src, 800));
  const schema = {"@context":"https://schema.org","@type":"Product","name":name,"description":description,"sku":String(p.id),"image":imageUrls,"brand":merchantBrand(p.vendor)?{"@type":"Brand","name":merchantBrand(p.vendor)}:undefined,"offers":{"@type":"Offer","url":url,"priceCurrency":"UAH","price":price.toFixed(2),"availability":"https://schema.org/InStock","itemCondition":"https://schema.org/NewCondition"}};
  const gallery = imageUrls.map((src,index) => '<img src="'+htmlEscape(src)+'" alt="'+htmlEscape(name)+' — фото '+(index+1)+'" width="800" height="800" '+(index===0?'fetchpriority="high"':'loading="lazy"')+' decoding="async">').join("");
  const html = '<!doctype html><html lang="uk"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>'+htmlEscape(name)+' — ВАРТО</title><meta name="description" content="'+htmlEscape(metaDescription)+'"><link rel="canonical" href="'+htmlEscape(url)+'"><meta property="og:type" content="product"><meta property="og:title" content="'+htmlEscape(name)+'"><meta property="og:description" content="'+htmlEscape(description.slice(0,300))+'"><meta property="og:url" content="'+htmlEscape(url)+'">'+(image?'<meta property="og:image" content="'+htmlEscape(merchantImageUrl(image,800))+'">':'')+'<script type="application/ld+json">'+JSON.stringify(schema).replace(/</g,"\\u003c")+'</script><style>body{font:16px system-ui,sans-serif;max-width:1050px;margin:32px auto;padding:0 18px;color:#222}.gallery{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:12px;margin:22px 0}.gallery img{display:block;width:100%;height:230px;object-fit:contain;background:#f6f5ef;border-radius:8px}a{color:inherit}.price{font-size:1.5rem;font-weight:700}.cta{display:inline-block;background:#30483a;color:white;padding:13px 18px;text-decoration:none;border-radius:4px}@media(max-width:520px){.gallery{grid-template-columns:repeat(2,minmax(0,1fr))}.gallery img{height:160px}}</style></head><body><a href="/">← ВАРТО — інтернет-магазин</a><main><h1>'+htmlEscape(name)+'</h1>'+(gallery?'<div class="gallery">'+gallery+'</div>':'')+'<p>'+htmlEscape(description)+'</p><p class="price">'+price.toLocaleString("uk-UA")+' грн</p><p>В наявності</p><p><a class="cta" href="/#catalog">Повернутися до каталогу ВАРТО</a></p></main></body></html>';
  return new Response(html,{headers:{"content-type":"text/html; charset=utf-8","cache-control":"public, max-age=900","x-content-type-options":"nosniff"}});
}
// VARTO_STATIC_ASSETS_IMAGE_OPTIMIZATION_DEPLOY_TRIGGER_2026_12_25
// VARTO_ACCESSIBILITY_STATIC_ASSETS_DEPLOY_2026_12_25
// VARTO_FINAL_ACCESSIBILITY_DEPLOY_2026_12_25
// VARTO_CONTRAST_DEPLOY_2026_12_25
function htmlEscape(value) {
  return String(value ?? "").replace(/[&<>"']/g, ch => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[ch]));
}

async function findFeedProducts(ids) {
  const wanted = new Set(ids);
  const found = new Map();
  if (!wanted.size) return found;

  // Use the same bounded byte-range strategy as the catalog importer.
  // The supplier closes long full-feed connections, so order checks must not stream 615 MB at once.
  const probe = await fetch(FEED_URL, {
    headers: { range: "bytes=0-0", "accept-encoding": "identity" },
    cache: "no-store"
  });
  const probeRange = probe.headers.get("content-range") || "";
  const probeMatch = probeRange.match(/^bytes 0-0\/(\d+)$/);
  const feedETag = probe.headers.get("etag") || "";
  await probe.body?.cancel().catch(() => {});
  if (probe.status !== 206 || !probeMatch) throw new Error("Прайс постачальника не підтримує перевірку частинами.");
  const totalBytes = Number(probeMatch[1]);
  if (!Number.isSafeInteger(totalBytes) || totalBytes < 2) throw new Error("Некоректний розмір прайсу постачальника.");

  const RANGE_BYTES = 8 * 1024 * 1024;
  const decoder = new TextDecoder("utf-8");
  let buffer = "";
  let categories = {};
  let inOffers = false;

  const consume = text => {
    buffer += text;
    if (!inOffers) {
      const firstOffer = buffer.search(/<offer\b/i);
      if (firstOffer === -1) return;
      categories = readCategories(buffer.slice(0, firstOffer));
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
      }
      if (found.size === wanted.size) break;
    }
  };

  let byteOffset = 0;
  while (byteOffset < totalBytes && found.size < wanted.size) {
    const rangeEnd = byteOffset === 0 ? 0 : Math.min(totalBytes - 1, byteOffset + RANGE_BYTES - 1);
    const expectedLength = rangeEnd - byteOffset + 1;
    let rangeBytes = null;
    let lastError = null;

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
          signal: AbortSignal.timeout(30000)
        });
        const receivedRange = response.headers.get("content-range") || "";
        const match = receivedRange.match(/^bytes (\d+)-(\d+)\/(\d+)$/);
        if (response.status !== 206 || !match ||
            Number(match[1]) !== byteOffset ||
            Number(match[2]) !== rangeEnd ||
            Number(match[3]) !== totalBytes ||
            (feedETag && response.headers.get("etag") && response.headers.get("etag") !== feedETag)) {
          await response.body?.cancel().catch(() => {});
          throw new Error("Некоректна частина прайсу: HTTP " + response.status);
        }
        const received = new Uint8Array(await response.arrayBuffer());
        if (received.byteLength !== expectedLength) throw new Error("Неповна частина прайсу.");
        rangeBytes = received;
      } catch (error) {
        lastError = error;
        if (attempt < 3) await new Promise(resolve => setTimeout(resolve, attempt * 700));
      }
    }

    if (!rangeBytes) throw new Error("Не вдалося прочитати прайс постачальника: " + String(lastError?.message || lastError));
    consume(decoder.decode(rangeBytes, { stream: true }));
    byteOffset = rangeEnd + 1;
  }

  if (byteOffset === totalBytes) consume(decoder.decode());
  return found;
}

async function createOrder(request, env) {
  if (request.method !== "POST") return Response.json({ error: "Метод не підтримується." }, { status: 405 });
  if (!env.TELEGRAM_BOT_TOKEN) return Response.json({ error: "Прийом замовлень ще не підключено. Спробуй пізніше." }, { status: 503 });
  if (!env.DB) return Response.json({ error: "База замовлень тимчасово недоступна. Спробуй пізніше." }, { status: 503 });
  if (!String(request.headers.get("content-type") || "").toLowerCase().includes("application/json")) return Response.json({ error: "Непідтримуваний формат запиту." }, { status: 415 });
  const contentLength = Number(request.headers.get("content-length") || 0);
  if (contentLength > 32768) return Response.json({ error: "Занадто великий запит." }, { status: 413 });
  let rawBody;
  try { rawBody = await request.text(); } catch { return Response.json({ error: "Не вдалося прочитати запит." }, { status: 400 }); }
  if (new TextEncoder().encode(rawBody).byteLength > 32768) return Response.json({ error: "Занадто великий запит." }, { status: 413 });
  let data;
  try { data = JSON.parse(rawBody); } catch { return Response.json({ error: "Перевір дані замовлення." }, { status: 400 }); }
  if (!data || typeof data !== "object" || Array.isArray(data)) return Response.json({ error: "Некоректні дані замовлення." }, { status: 400 });
  const name = String(data.name || "").trim().replace(/\s+/g, " ").slice(0, 80);
  const phone = String(data.phone || "").trim().slice(0, 30);
  const deliveryService = String(data.delivery_service || "").trim();
  const city = String(data.city || "").trim().slice(0, 80);
  const warehouse = String(data.warehouse || "").trim().slice(0, 80);
  const comment = String(data.comment || "").trim().slice(0, 200);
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
  let currentProducts = new Map();
  try {
    const placeholders = requested.map(() => "?").join(",");
    const result = await env.DB.prepare(
      "SELECT id,name,price,stock FROM products WHERE id IN (" + placeholders + ") AND stock > 0"
    ).bind(...requested.map(item => item.id)).all();
    for (const row of result.results || []) {
      currentProducts.set(String(row.id), {
        id: String(row.id),
        name: String(row.name || ""),
        price: Number(row.price),
        stock: Number(row.stock) || 0
      });
    }
  } catch {
    return Response.json({ error: "Не вдалося перевірити каталог замовлення. Спробуй пізніше." }, { status: 503 });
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
  // The order is validated against the latest imported D1 catalog snapshot and delivered to the shop owner Telegram. Confirm final availability and price in DROPS before manual fulfillment.
  const lines = items.map((item, i) => String(i + 1) + ". " + item.title.slice(0, 60) + " (код " + item.id.slice(0, 24) + ") — " + item.price.toLocaleString("uk-UA") + " грн × " + item.qty + " = " + (item.price * item.qty).toLocaleString("uk-UA") + " грн");
  const message = [
    "НОВЕ ЗАМОВЛЕННЯ — ВАРТО",
    "Статус: очікує ручного підтвердження та оформлення в DROPS",
    "Номер: " + externalOrderId,
    "",
    "Покупець: " + name,
    "Телефон: " + phone,
    "Доставка: " + (deliveryService === "np" ? "Нова пошта" : "Укрпошта") + ", " + city + ", " + warehouse,
    comment ? "Коментар: " + comment : "",
    "",
    "Товари:",
    ...lines,
    "",
    "Разом: " + total.toLocaleString("uk-UA") + " грн",
    "",
    "Постачальнику автоматично НЕ відправлено. Перевір і створи замовлення вручну в кабінеті DROPS."
  ].filter(Boolean).join("\n").slice(0, 3900);
  try {
    const telegramResponse = await fetch("https://api.telegram.org/bot" + env.TELEGRAM_BOT_TOKEN + "/sendMessage", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ chat_id: TELEGRAM_OWNER_CHAT_ID, text: message, disable_web_page_preview: true })
    });
    const telegramResult = await telegramResponse.json();
    if (!telegramResponse.ok || telegramResult.ok !== true) {
      await env.DB.prepare("DELETE FROM catalog_meta WHERE key = ? AND value = 'sending'").bind(orderKey).run();
      return Response.json({ error: "Не вдалося надіслати замовлення в Telegram. Спробуй ще раз або зв’яжися з магазином." }, { status: 502 });
    }
  } catch {
    // Telegram may have accepted the message before the connection failed. Keep the order claim locked to avoid a duplicate notification.
    return Response.json({ error: "Не вдалося підтвердити доставку повідомлення в Telegram. Замовлення могло вже надійти магазину. Не надсилай його повторно; зв’яжися з магазином для перевірки." }, { status: 502 });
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
      return cachedApiResponse(request, 300, async () => {
      const checks = { orderMode: "manual_telegram", supplierApiCallsEnabled: false, telegramConfigured: Boolean(env.TELEGRAM_BOT_TOKEN), databaseConfigured: Boolean(env.DB) };
      let databaseReady = false, productCount = null, availableProductCount = null, importStatus = null, importCursor = null, databaseError = null;
      if (env.DB) {
        try {
          const [statsRow, statusRow, cursorRow] = await Promise.all([
            env.DB.prepare("SELECT COUNT(*) AS count, COALESCE(SUM(CASE WHEN stock > 0 THEN 1 ELSE 0 END),0) AS available FROM products").first(),
            env.DB.prepare("SELECT value FROM catalog_meta WHERE key = ?").bind("import_status").first(),
            env.DB.prepare("SELECT value FROM catalog_meta WHERE key = ?").bind("import_cursor").first()
          ]);
          databaseReady = true;
          productCount = Number(statsRow?.count || 0);
          availableProductCount = Number(statsRow?.available || 0);
          importStatus = statusRow?.value || "not_started";
          importCursor = Number(cursorRow?.value || 0);
        } catch (error) {
          databaseError = String(error?.message || error);
        }
      }
      let telegramReady = false;
      let telegramRecipientReady = false;
      if (env.TELEGRAM_BOT_TOKEN) {
        try {
          const [meResponse, recipientResponse] = await Promise.all([
            fetch("https://api.telegram.org/bot" + env.TELEGRAM_BOT_TOKEN + "/getMe"),
            fetch("https://api.telegram.org/bot" + env.TELEGRAM_BOT_TOKEN + "/getChat?chat_id=" + encodeURIComponent(TELEGRAM_OWNER_CHAT_ID))
          ]);
          const [meBody, recipientBody] = await Promise.all([meResponse.json(), recipientResponse.json()]);
          telegramReady = meResponse.ok && meBody.ok === true;
          telegramRecipientReady = recipientResponse.ok && recipientBody.ok === true;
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
      checks.availableProductCount = availableProductCount;
      checks.importStatus = importStatus;
      checks.importCursor = importCursor;
      if (databaseError) checks.databaseError = databaseError;
      checks.telegramReady = telegramReady;
      checks.telegramRecipientReady = telegramRecipientReady;
      checks.feedReady = feedReady;
      checks.feedHttpStatus = feedStatus;
      checks.catalogReady = databaseReady && availableProductCount > 0 && importStatus === "complete";
      // Do not report the store as launch-ready while the supplier import is partial.
      // This prevents a large but incomplete catalog from being mistaken for the finished storefront.
      checks.readyForStorefront = checks.catalogReady;
      checks.readyToReceiveManualOrders = checks.catalogReady && telegramReady && telegramRecipientReady;
      return Response.json(checks, { status: databaseReady ? 200 : 503, headers: { "cache-control": "no-store" } });
      });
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
    if (url.pathname === "/api/catalog-import-start") {
      if (request.method !== "POST") return Response.json({ status: "error", message: "Method not allowed." }, { status: 405 });
      if (!env.DB || !env.CATALOG_IMPORT_KEY) return Response.json({ status: "error", message: "Import is not configured." }, { status: 503 });
      if ((request.headers.get("x-catalog-import-key") || "") !== env.CATALOG_IMPORT_KEY) return Response.json({ status: "error", message: "Доступ до імпорту заборонено." }, { status: 403 });
      let statusRow, cursorRow, tokenRow;
      try {
        [statusRow, cursorRow, tokenRow] = await Promise.all([
          env.DB.prepare("SELECT value FROM catalog_meta WHERE key = ?").bind("import_status").first(),
          env.DB.prepare("SELECT value FROM catalog_meta WHERE key = ?").bind("import_cursor").first(),
          env.DB.prepare("SELECT value FROM catalog_meta WHERE key = ?").bind("import_run_token").first()
        ]);
      } catch (error) {
        return Response.json({ status: "error", message: "Не вдалося прочитати стан імпорту: " + String(error?.message || error) }, { status: 503, headers: { "cache-control": "no-store" } });
      }
      const status = statusRow?.value || "not_started";
      if (status === "in_progress") {
        let cursor = Math.max(0, Number(cursorRow?.value) || 0);
        let syncToken = String(tokenRow?.value || "");
        // If a previous run advanced the cursor without saving any valid products,
        // restart from zero with a fresh token. This prevents a false completion
        // and ensures stale-stock cleanup only follows a genuinely populated sync.
        if (syncToken) {
          const savedCount = await env.DB.prepare("SELECT COUNT(*) AS count FROM products WHERE updated_at = ?").bind(syncToken).first();
          if (cursor > 0 && Number(savedCount?.count || 0) === 0) {
            cursor = 0;
            syncToken = crypto.randomUUID();
            await env.DB.batch([
              env.DB.prepare("INSERT INTO catalog_meta (key,value,updated_at) VALUES ('import_cursor','0',CURRENT_TIMESTAMP) ON CONFLICT(key) DO UPDATE SET value='0',updated_at=CURRENT_TIMESTAMP"),
              env.DB.prepare("INSERT INTO catalog_meta (key,value,updated_at) VALUES ('import_run_token',?,CURRENT_TIMESTAMP) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=CURRENT_TIMESTAMP").bind(syncToken)
            ]);
            return Response.json({ status: "ok", cursor, syncToken, resumed: false, restarted: true }, { headers: { "cache-control": "no-store" } });
          }
        }
        // Recover interrupted imports whose status/cursor were saved but run token was lost.
        if (!syncToken) {
          syncToken = crypto.randomUUID();
          await env.DB.prepare("INSERT INTO catalog_meta (key,value,updated_at) VALUES ('import_run_token',?,CURRENT_TIMESTAMP) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=CURRENT_TIMESTAMP").bind(syncToken).run();
        }
        return Response.json({ status: "ok", cursor, syncToken, resumed: true }, { headers: { "cache-control": "no-store" } });
      }
      const syncToken = crypto.randomUUID();
      await env.DB.batch([
        env.DB.prepare("INSERT INTO catalog_meta (key,value,updated_at) VALUES ('import_cursor','0',CURRENT_TIMESTAMP) ON CONFLICT(key) DO UPDATE SET value='0',updated_at=CURRENT_TIMESTAMP"),
        env.DB.prepare("INSERT INTO catalog_meta (key,value,updated_at) VALUES ('import_status','in_progress',CURRENT_TIMESTAMP) ON CONFLICT(key) DO UPDATE SET value='in_progress',updated_at=CURRENT_TIMESTAMP"),
        env.DB.prepare("INSERT INTO catalog_meta (key,value,updated_at) VALUES ('import_run_token',?,CURRENT_TIMESTAMP) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=CURRENT_TIMESTAMP").bind(syncToken)
      ]);
      return Response.json({ status: "ok", cursor: 0, syncToken, resumed: false }, { headers: { "cache-control": "no-store" } });
    }
    if (url.pathname === "/api/catalog-import-batch") {
      if (request.method !== "POST") return Response.json({status:"error",message:"Method not allowed."},{status:405});
      if (!env.DB || !env.CATALOG_IMPORT_KEY) return Response.json({status:"error",message:"Import is not configured."},{status:503});
      const supplied = request.headers.get("x-catalog-import-key") || "";
      if (supplied !== env.CATALOG_IMPORT_KEY) return Response.json({status:"error",message:"Доступ до імпорту заборонено."},{status:403});
      if (!String(request.headers.get("content-type") || "").toLowerCase().includes("application/json")) return Response.json({status:"error",message:"Потрібен JSON-запит."},{status:415});
      const length = Number(request.headers.get("content-length") || 0);
      if (length > 180000) return Response.json({status:"error",message:"Партія завелика."},{status:413});
      let rawBody;
      try { rawBody = await request.text(); } catch { return Response.json({status:"error",message:"Не вдалося прочитати запит."},{status:400}); }
      if (new TextEncoder().encode(rawBody).byteLength > 180000) return Response.json({status:"error",message:"Партія завелика."},{status:413});
      let data;
      try { data = JSON.parse(rawBody); } catch { return Response.json({status:"error",message:"Некоректний JSON."},{status:400}); }
      if (!data || typeof data !== "object" || Array.isArray(data) || !Array.isArray(data.products) || data.products.length > 50) return Response.json({status:"error",message:"Партія має містити до 50 товарів."},{status:400});
      const offset = Number(data.offset);
      const nextOffset = Number(data.nextOffset);
      if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(nextOffset) || nextOffset < offset || (nextOffset === offset && !(data.complete === true && data.products.length === 0)) || nextOffset - offset > 500) return Response.json({status:"error",message:"Некоректний курсор партії."},{status:400});
      const [saved, tokenRow, statusRow] = await Promise.all([
        env.DB.prepare("SELECT value FROM catalog_meta WHERE key = ?").bind("import_cursor").first(),
        env.DB.prepare("SELECT value FROM catalog_meta WHERE key = ?").bind("import_run_token").first(),
        env.DB.prepare("SELECT value FROM catalog_meta WHERE key = ?").bind("import_status").first()
      ]);
      const current = Math.max(0, Number(saved?.value) || 0);
      const syncToken = String(data.syncToken || "");
      const activeToken = String(tokenRow?.value || "");
      if (statusRow?.value !== "in_progress" || !activeToken) return Response.json({status:"error",message:"Немає активного запуску імпорту."},{status:409});
      if (offset !== current) return Response.json({status:"error",message:"Курсор змінився. Партію не записано.",currentCursor:current},{status:409});
      if (!syncToken || syncToken !== activeToken) return Response.json({status:"error",message:"Токен поточного імпорту не збігається. Партію не записано."},{status:409});
      const clean = [];
      for (const p of data.products) {
        if (!p || typeof p !== "object") return Response.json({status:"error",message:"Некоректний товар у партії."},{status:400});
        const supplierPrice = Number(p.supplierPrice ?? p.price);
        const item = {
          id:String(p.id || "").slice(0,80), name:String(p.name || "").slice(0,500),
          supplierPrice, price:Math.round(supplierPrice * 1.2), stock:Math.max(0,Math.floor(Number(p.stock)||0)),
          category:String(p.category || "daily").slice(0,40), categoryName:String(p.categoryName || "").slice(0,200),
          categoryPath:String(p.categoryPath || "").slice(0,500), image:(() => { let urls=[]; try { const parsed=JSON.parse(String(p.image || "[]")); if(Array.isArray(parsed)) urls=parsed.filter(value => typeof value === "string" && /^https:\/\//i.test(value)); } catch {} let safe=[]; for (const url of urls) { const next=[...safe,url]; if(JSON.stringify(next).length>6000) break; safe=next; } return JSON.stringify(safe); })(),
          description:String(p.description || "").slice(0,20000), vendor:String(p.vendor || "").slice(0,200)
        };
        if (!item.id || !item.name || !Number.isFinite(item.supplierPrice) || item.supplierPrice <= 0 || !Number.isFinite(item.price) || item.price <= 0) return Response.json({status:"error",message:"Товар має некоректний ID, назву або ціну."},{status:400});
        clean.push(item);
      }
      if (data.complete === true && data.cleanup === true && clean.length === 0) {
        const importedRow = await env.DB.prepare("SELECT COUNT(*) AS count FROM products WHERE updated_at = ?").bind(syncToken).first();
        if (Number(importedRow?.count || 0) < 1) {
          return Response.json({status:"error",message:"У поточному запуску не збережено жодного валідного товару. Каталог не позначено завершеним і залишки не змінено."},{status:409});
        }
      }
      const statements = clean.map(p => env.DB.prepare(
        "INSERT INTO products (id,name,supplier_price,price,stock,category,category_name,category_path,image,description,vendor,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name,supplier_price=excluded.supplier_price,price=excluded.price,stock=excluded.stock,category=excluded.category,category_name=excluded.category_name,category_path=excluded.category_path,image=excluded.image,description=excluded.description,vendor=excluded.vendor,updated_at=excluded.updated_at"
      ).bind(p.id,p.name,p.supplierPrice,p.price,p.stock,p.category,p.categoryName,p.categoryPath,p.image,p.description,p.vendor,syncToken));
      statements.push(env.DB.prepare("INSERT INTO catalog_meta (key,value,updated_at) VALUES ('import_cursor',?,CURRENT_TIMESTAMP) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=CURRENT_TIMESTAMP").bind(String(nextOffset)));
      statements.push(env.DB.prepare("INSERT INTO catalog_meta (key,value,updated_at) VALUES ('import_status',?,CURRENT_TIMESTAMP) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=CURRENT_TIMESTAMP").bind(data.complete === true ? "complete" : "in_progress"));
      if (data.complete === true && syncToken && data.cleanup === true) {
        statements.push(env.DB.prepare("UPDATE products SET stock = 0, updated_at = CURRENT_TIMESTAMP WHERE updated_at != ? AND stock > 0").bind(syncToken));
      }
      if (data.complete === true && syncToken) {
        statements.push(env.DB.prepare("DELETE FROM catalog_meta WHERE key = 'import_run_token'"));
      }
      await env.DB.batch(statements);
      return Response.json({status:"ok", imported:clean.length, nextOffset, complete:data.complete === true},{headers:{"cache-control":"no-store"}});
    }
    if (url.pathname === "/api/merchant-export" && request.method === "GET") {
      if (!env.DB || !env.CATALOG_IMPORT_KEY) return Response.json({status:"error",message:"Export is not configured."},{status:503});
      if ((request.headers.get("x-catalog-import-key") || "") !== env.CATALOG_IMPORT_KEY) return Response.json({status:"error",message:"Доступ заборонено."},{status:403});
      const after = Number(url.searchParams.get("after") || 0);
      if (!Number.isSafeInteger(after) || after < 0) return Response.json({status:"error",message:"Некоректний курсор."},{status:400});
      const limit = 100;
      try {
        const result = await env.DB.prepare("SELECT rowid AS feed_rowid,id,name,price,stock,image,description,vendor,category_path FROM products WHERE stock > 0 AND price > 0 AND rowid > ? ORDER BY rowid LIMIT ?").bind(after,limit).all();
        const products = result.results || [];
        const nextCursor = products.length ? Number(products[products.length - 1].feed_rowid) : after;
        return Response.json({status:"ok",products,nextCursor,complete:products.length < limit},{headers:{"cache-control":"no-store","x-content-type-options":"nosniff"}});
      } catch(error) {
        return Response.json({status:"error",message:"Не вдалося прочитати каталог для експорту: "+String(error?.message||error)},{status:500});
      }
    }
    if (["/delivery","/returns","/privacy"].includes(url.pathname) && request.method === "GET") { const page = url.pathname.slice(1) + ".html"; return env.ASSETS.fetch(new Request(new URL("/" + page, url), request)); }
    if (url.pathname === "/robots.txt" && request.method === "GET") return new Response("User-agent: *\nAllow: /\nSitemap: https://divine-hat-e7ac.varto-shop.workers.dev/sitemap-static.xml\nSitemap: https://divine-hat-e7ac.varto-shop.workers.dev/sitemap.xml\n", { headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "public, max-age=3600" } });
    if (url.pathname === "/sitemap-static.xml" && request.method === "GET") {
      const base = "https://divine-hat-e7ac.varto-shop.workers.dev";
      const xml = '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
        "<url><loc>" + base + "/</loc></url>\n" +
        "<url><loc>" + base + "/privacy</loc></url>\n" +
        "<url><loc>" + base + "/returns</loc></url>\n" +
        "<url><loc>" + base + "/delivery</loc></url>\n" +
        "</urlset>";
      return new Response(xml, { headers: { "content-type": "application/xml; charset=utf-8", "cache-control": "public, max-age=3600", "x-content-type-options": "nosniff" } });
    }
    if ((url.pathname === "/sitemap.xml" || /^\/sitemap-products-\d+\.xml$/.test(url.pathname)) && request.method === "GET") return sitemapResponse(url, env);
    if (url.pathname === "/merchant-image" && (request.method === "GET" || request.method === "HEAD")) return merchantImageResponse(url, request.method);
    if (url.pathname === "/merchant-feed.xml" && request.method === "GET") return productFeedResponse(request, env);
    if (url.pathname.startsWith("/product/") && request.method === "GET") return productLandingResponse(decodeURIComponent(url.pathname.slice("/product/".length)), env);
    if (url.pathname === "/api/categories" && request.method === "GET") {
      return cachedApiResponse(request, 86400, () => getCategories(env));
    }
    if (url.pathname === "/api/products" && request.method === "GET") {
      return cachedApiResponse(request, 86400, () => getProducts(url, env));
    }
    if (url.pathname === "/api/product" && request.method === "GET") return cachedApiResponse(request, 86400, () => getProductDetail(url, env));
    if (url.pathname === "/api/catalog-import") {
      return Response.json({ status: "error", message: "Цей застарілий імпортер вимкнено. Використовуй потоковий імпорт через GitHub Actions." }, { status: 410, headers: { "cache-control": "no-store" } });
    }
    if (url.pathname === "/api/order") return createOrder(request, env);
    return env.ASSETS.fetch(request);
  }
};

// VARTO_WORKER_RECOVERY_DEPLOY_TRIGGER_2026_12_22: ensure the recovery logic is redeployed.
