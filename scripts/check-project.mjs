import assert from "node:assert/strict";
import { readFile, access } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const read = path => readFile(resolve(root, path), "utf8");
const required = [
  "public/index.html", "public/app.js", "public/style.css", "public/catalog-import.html",
  "public/privacy.html", "public/returns.html", "worker.js", "wrangler.jsonc",
  "migrations/0001_create_catalog.sql", "migrations/0002_catalog_indexes.sql",
  "scripts/import-catalog.mjs"
];
for (const path of required) {
  await access(resolve(root, path));
}

const [html, app, css, worker, importer, statusPage, privacy, returns] = await Promise.all([
  read("public/index.html"), read("public/app.js"), read("public/style.css"), read("worker.js"),
  read("scripts/import-catalog.mjs"), read("public/catalog-import.html"),
  read("public/privacy.html"), read("public/returns.html")
]);

const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map(match => match[1]);
assert.equal(new Set(ids).size, ids.length, "index.html contains duplicate IDs");
for (const match of app.matchAll(/\$\("#([^"]+)"\)/g)) {
  assert.ok(ids.includes(match[1]), `app.js expects missing #${match[1]} in index.html`);
}

for (const asset of ['href="style.css"', 'src="app.js"']) {
  assert.ok(html.includes(asset), `index.html is missing ${asset}`);
}
assert.ok(html.includes("privacy.html") || html.includes('href="/privacy"'), "Storefront is missing a privacy-policy link");
assert.ok(html.includes("returns.html") || html.includes('href="/returns"'), "Storefront is missing a returns-policy link");
assert.ok(css.includes("@media(max-width:700px)"), "Responsive mobile styles are missing");
assert.ok(ids.includes("productDialog") && ids.includes("detailGallery") && ids.includes("detailDescription"), "Product detail dialog and gallery are missing");
assert.ok(app.includes('if(!dialog.open)dialog.showModal()'), "Product cards do not open the product detail dialog");
assert.ok(app.includes('fetch("/api/product?id="'), "Product detail dialog must fetch full details on demand");
assert.ok(app.includes("full.images"), "Product detail dialog does not render the full photo gallery");
assert.ok(worker.includes('url.pathname === "/api/product"'), "Worker product detail route is missing");
assert.ok(worker.includes("json_extract(image, '$[0]') ELSE image END AS image"), "Catalog list query must fetch only the thumbnail image");
assert.ok(worker.includes("image,description,vendor FROM products"), "Product detail query must retain full descriptions and galleries");
assert.ok(app.includes("limit=24&categoryPath="), "Initial catalog page must load 24 lightweight products by supplier category path");
assert.ok(worker.includes('url.pathname === "/api/categories"'), "Full supplier category tree endpoint is missing");
assert.ok(app.includes('fetch("/api/categories"'), "Storefront must load categories dynamically from the supplier catalog");
assert.ok(app.includes('fetch("/api/products?'), "Storefront catalog API call is missing");
assert.ok(app.includes('fetch("/api/order"'), "Storefront order API call is missing");
assert.ok(app.includes('signal:AbortSignal.timeout(30000)'), "Order submission must time out instead of hanging indefinitely");
assert.ok(app.includes("Замовлення могло вже надійти магазину"), "Ambiguous order network failures must warn against duplicate submissions");
assert.ok(worker.includes('url.pathname === "/api/products"'), "Worker products route is missing");
assert.ok(worker.includes("ORDER BY name, id LIMIT ? OFFSET ?"), "Catalog pagination must use a deterministic tie-breaker");
assert.ok(worker.includes('url.pathname === "/api/order"'), "Worker order route is missing");
assert.ok(worker.includes('url.pathname === "/api/catalog-import-start"'), "Protected import-start route is missing");
assert.ok(worker.includes('url.pathname === "/api/catalog-import-batch"'), "Protected import-batch route is missing");
assert.ok(importer.includes('"x-catalog-import-key": KEY'), "Importer authorization header does not match Worker");
assert.ok(importer.includes('"/api/catalog-import-start"'), "Importer does not start or resume a sync run");
assert.ok(importer.includes('"/api/catalog-import-batch"'), "Importer does not send catalog batches");
assert.ok(importer.includes("raw.categoryid || raw.categoryId"), "XML categoryId normalization is missing");
assert.ok(!worker.includes('String(p.description || "").slice(0,220)'), "Worker must not truncate product descriptions");
assert.ok(!importer.includes(".slice(0, 220)"), "Importer must not truncate product descriptions");
assert.ok(worker.includes("updated_at != ? AND stock > 0"), "Completed catalog sync does not hide stale stock");
assert.ok(worker.includes("SELECT COUNT(*) AS count FROM products WHERE updated_at = ?"), "Final catalog cleanup must require at least one valid product from this sync run");
assert.ok(importer.includes("products: [], complete: true }, syncToken, true"), "Resumed-at-end import must still run guarded stale-stock cleanup");
assert.ok(worker.includes("import_run_token"), "Resumable sync token persistence is missing");
assert.ok(statusPage.includes("/api/ready-check"), "Catalog status page does not check Worker readiness");
assert.ok(!statusPage.includes("/api/catalog-import?"), "Status page still calls the retired Worker importer");
assert.ok(worker.includes("supplierApiCallsEnabled: false"), "Manual supplier-order mode must remain disabled");
assert.ok(worker.includes("new TextEncoder().encode(rawBody).byteLength > 32768"), "Order request body size limit is missing");
assert.ok(worker.includes('new TextEncoder().encode(rawBody).byteLength > 180000'), "Catalog batch body size limit is missing");
assert.ok(importer.includes("MAX_BATCH_PRODUCTS = 50") && importer.includes("MAX_BATCH_BYTES = 120000"), "Catalog batches must be bounded by product count and payload size for full photo galleries and descriptions");
assert.ok(importer.includes('tag === "param" && currentOffer'), "Supplier product characteristics must be parsed from named XML params");
assert.ok(importer.includes('"Характеристики:\\n" + params.join("\\n")'), "Supplier product characteristics must be included in product details");
assert.ok(worker.includes("JSON.stringify(safe)"), "Catalog image URLs must be stored as valid JSON without truncating the JSON string");
assert.ok(worker.includes('statusRow?.value !== "in_progress" || !activeToken'), "Catalog batches must require an active import run");
assert.ok(worker.includes('!syncToken || syncToken !== activeToken'), "Catalog batches must require the active sync token");
assert.ok(worker.includes("Не надсилай його повторно"), "Ambiguous Telegram delivery must prevent duplicate order submissions");
assert.ok(app.includes('err?.name==="TimeoutError"'), "Order timeout errors must be treated as ambiguous to prevent duplicate submissions");
assert.ok(app.includes("Math.min(p.stock,99)"), "Per-product order quantity limit is missing");
assert.ok(app.includes("cart.length>=20"), "Maximum distinct order items limit is missing");
assert.ok(worker.includes('checks.catalogReady = databaseReady && availableProductCount > 0 && importStatus === "complete"'), "Store readiness must require available products and a completed catalog");
assert.ok(privacy.includes("@VartoOrders_bot"), "Privacy page must show the store contact");
assert.ok(returns.includes("@VartoOrders_bot"), "Returns page must show the store contact");

console.log("Project checks passed: required files, storefront selectors/assets, API routes, importer auth, status page, and manual-order safeguards.");
