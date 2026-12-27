const OLX_AUTH_URL = "https://www.olx.ua/oauth/authorize/";
const OLX_TOKEN_URL = "https://www.olx.ua/api/open/oauth/token";
const BASE_URL = "https://divine-hat-e7ac.varto-shop.workers.dev";
const CALLBACK_PATH = "/api/olx/callback";
const STATE_TTL_SECONDS = 600;

function noStore(headers = {}) {
  return { ...headers, "cache-control": "no-store", "x-content-type-options": "nosniff" };
}
function html(body, status = 200) {
  return new Response(body, { status, headers: noStore({ "content-type": "text/html; charset=utf-8", "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'", "referrer-policy": "no-referrer" }) });
}
function json(data, status = 200) {
  return Response.json(data, { status, headers: noStore() });
}
function safeEqual(a, b) {
  const x = new TextEncoder().encode(String(a || ""));
  const y = new TextEncoder().encode(String(b || ""));
  if (x.length !== y.length || !x.length) return false;
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i];
  return diff === 0;
}
function base64ToBytes(value) {
  const binary = atob(value);
  return Uint8Array.from(binary, ch => ch.charCodeAt(0));
}
function bytesToBase64(value) {
  let binary = "";
  for (const byte of value) binary += String.fromCharCode(byte);
  return btoa(binary);
}
async function sha256(value) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map(x => x.toString(16).padStart(2, "0")).join("");
}
async function encryptionKey(env) {
  if (!env.OLX_TOKEN_ENCRYPTION_KEY) throw new Error("OLX token encryption is not configured.");
  const raw = base64ToBytes(env.OLX_TOKEN_ENCRYPTION_KEY);
  if (raw.length !== 32) throw new Error("OLX_TOKEN_ENCRYPTION_KEY must be a base64-encoded 32-byte key.");
  return crypto.subtle.importKey("raw", raw, { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
}
async function encryptBundle(bundle, env) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await encryptionKey(env);
  const clear = new TextEncoder().encode(JSON.stringify(bundle));
  const cipher = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, clear);
  return JSON.stringify({ v: 1, iv: bytesToBase64(iv), data: bytesToBase64(new Uint8Array(cipher)) });
}
async function decryptBundle(value, env) {
  const record = JSON.parse(value || "{}");
  if (record.v !== 1 || !record.iv || !record.data) throw new Error("Stored OLX token bundle is invalid.");
  const key = await encryptionKey(env);
  const clear = await crypto.subtle.decrypt({ name: "AES-GCM", iv: base64ToBytes(record.iv) }, key, base64ToBytes(record.data));
  return JSON.parse(new TextDecoder().decode(clear));
}
function connectPage() {
  return html(`<!doctype html><html lang="uk"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Підключення OLX — ВАРТО</title><style>body{font:16px system-ui;max-width:520px;margin:48px auto;padding:0 18px;color:#222}input,button{box-sizing:border-box;width:100%;padding:13px;margin:8px 0;border:1px solid #bbb;border-radius:8px;font:inherit}button{background:#171717;color:white;border:0}small{color:#555}</style><h1>Підключення OLX — ВАРТО</h1><p>Введи службовий ключ Cloudflare, щоб розпочати безпечну авторизацію OLX. Ключ не зберігається на цій сторінці.</p><form id="f"><label>Службовий ключ<input id="k" type="password" autocomplete="off" required></label><button>Підключити OLX</button></form><p id="m" role="status"></p><script>document.getElementById('f').addEventListener('submit',async e=>{e.preventDefault();const m=document.getElementById('m');m.textContent='Переходимо до OLX…';try{const r=await fetch('/api/olx/connect',{method:'POST',headers:{'content-type':'application/json','x-varto-admin-key':document.getElementById('k').value},body:'{}'});const d=await r.json();if(!r.ok)throw new Error(d.message||'Не вдалося почати авторизацію');location.assign(d.authorizationUrl)}catch(err){m.textContent=err.message}})</script></html>`);
}
function resultPage(success, message) {
  const title = success ? "OLX підключено" : "Не вдалося підключити OLX";
  return html(`<!doctype html><html lang="uk"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title><body style="font:16px system-ui;max-width:520px;margin:48px auto;padding:0 18px"><h1>${title}</h1><p>${message}</p><p>Можеш закрити цю сторінку.</p></body></html>`, success ? 200 : 400);
}
async function exchangeToken(body, env) {
  const response = await fetch(OLX_TOKEN_URL, {
    method: "POST",
    headers: { "content-type": "application/json", "accept": "application/json" },
    body: JSON.stringify(body)
  });
  const text = await response.text();
  let data;
  try { data = JSON.parse(text); } catch { throw new Error("OLX повернув некоректну відповідь під час обміну токена."); }
  if (!response.ok || !data.access_token) {
    // Do not include upstream body: it may contain sensitive values.
    throw new Error("OLX відхилив обмін коду авторизації (HTTP " + response.status + ").");
  }
  return data;
}
async function saveTokenBundle(data, env) {
  const expiresIn = Math.max(60, Number(data.expires_in) || 3600);
  const bundle = {
    access_token: data.access_token,
    refresh_token: data.refresh_token || null,
    token_type: data.token_type || "Bearer",
    scope: data.scope || "read write v2",
    expires_at: Math.floor(Date.now() / 1000) + expiresIn - 60
  };
  if (!bundle.refresh_token) throw new Error("OLX не повернув refresh token; потрібна повторна перевірка OAuth-відповіді.");
  const encrypted = await encryptBundle(bundle, env);
  await env.DB.prepare("INSERT INTO olx_credentials (id, encrypted_bundle, updated_at) VALUES (1, ?, CURRENT_TIMESTAMP) ON CONFLICT(id) DO UPDATE SET encrypted_bundle=excluded.encrypted_bundle, updated_at=CURRENT_TIMESTAMP").bind(encrypted).run();
}
async function handleCallback(request, env, url) {
  if (request.method !== "GET") return json({ status: "error", message: "Method not allowed." }, 405);
  const oauthError = url.searchParams.get("error");
  if (oauthError) return resultPage(false, "Авторизацію скасовано або OLX повернув помилку. Повернись на сторінку підключення ВАРТО та спробуй ще раз.");
  const code = url.searchParams.get("code") || "";
  const state = url.searchParams.get("state") || "";
  if (!code || !state || code.length > 4096 || state.length > 256) return resultPage(false, "OLX не передав потрібні параметри авторизації.");
  if (!env.DB || !env.OLX_CLIENT_ID || !env.OLX_CLIENT_SECRET || !env.OLX_TOKEN_ENCRYPTION_KEY) return resultPage(false, "Інтеграція ще не налаштована на сервері. Не додавай повторно застосунок; звернись до налаштування ВАРТО.");
  try {
    const stateHash = await sha256(state);
    const saved = await env.DB.prepare("SELECT expires_at FROM olx_oauth_state WHERE state_hash = ?").bind(stateHash).first();
    if (!saved || Number(saved.expires_at) < Math.floor(Date.now() / 1000)) {
      await env.DB.prepare("DELETE FROM olx_oauth_state WHERE state_hash = ?").bind(stateHash).run();
      return resultPage(false, "Сеанс авторизації прострочений або вже використаний. Почни підключення знову.");
    }
    // Consume the one-time state before exchanging the authorization code.
    await env.DB.prepare("DELETE FROM olx_oauth_state WHERE state_hash = ?").bind(stateHash).run();
    const token = await exchangeToken({
      grant_type: "authorization_code",
      client_id: env.OLX_CLIENT_ID,
      client_secret: env.OLX_CLIENT_SECRET,
      code,
      scope: "v2 read write",
      redirect_uri: BASE_URL + CALLBACK_PATH
    }, env);
    await saveTokenBundle(token, env);
    return resultPage(true, "Обліковий запис OLX успішно авторизовано для ВАРТО. Токени збережені на сервері в зашифрованому вигляді.");
  } catch (error) {
    return resultPage(false, String(error?.message || "Не вдалося завершити авторизацію."));
  }
}
async function startConnect(request, env) {
  if (request.method !== "POST") return json({ status: "error", message: "Method not allowed." }, 405);
  const origin = request.headers.get("origin") || "";
  if (origin !== BASE_URL) return json({ status: "error", message: "Запит має надійти зі сторінки підключення ВАРТО." }, 403);
  if (!env.VARTO_OLX_ADMIN_KEY || !safeEqual(request.headers.get("x-varto-admin-key"), env.VARTO_OLX_ADMIN_KEY)) {
    return json({ status: "error", message: "Невірний службовий ключ." }, 403);
  }
  if (!env.DB || !env.OLX_CLIENT_ID || !env.OLX_CLIENT_SECRET || !env.OLX_TOKEN_ENCRYPTION_KEY) {
    return json({ status: "error", message: "На сервері ще не налаштовані OLX client ID, client secret або ключ шифрування." }, 503);
  }
  try {
    const state = bytesToBase64(crypto.getRandomValues(new Uint8Array(32))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
    const stateHash = await sha256(state);
    const expiry = Math.floor(Date.now() / 1000) + STATE_TTL_SECONDS;
    await env.DB.prepare("DELETE FROM olx_oauth_state WHERE expires_at < ?").bind(Math.floor(Date.now() / 1000)).run();
    await env.DB.prepare("INSERT INTO olx_oauth_state (state_hash, expires_at) VALUES (?, ?)").bind(stateHash, expiry).run();
    const authorize = new URL(OLX_AUTH_URL);
    authorize.searchParams.set("client_id", env.OLX_CLIENT_ID);
    authorize.searchParams.set("response_type", "code");
    authorize.searchParams.set("state", state);
    authorize.searchParams.set("scope", "read write v2");
    authorize.searchParams.set("redirect_uri", BASE_URL + CALLBACK_PATH);
    return json({ status: "ok", authorizationUrl: authorize.toString() });
  } catch {
    return json({ status: "error", message: "Не вдалося підготувати безпечний сеанс OLX." }, 500);
  }
}

async function loadTokenBundle(env) {
  const row = await env.DB.prepare("SELECT encrypted_bundle FROM olx_credentials WHERE id = 1").first();
  if (!row?.encrypted_bundle) throw new Error("OLX ще не підключено.");
  return decryptBundle(row.encrypted_bundle, env);
}
async function refreshOlxToken(env, bundle) {
  if (!bundle.refresh_token) throw new Error("Немає refresh token. Потрібно повторно підключити OLX.");
  const response = await fetch(OLX_TOKEN_URL, {
    method: "POST",
    headers: { "content-type": "application/json", "accept": "application/json" },
    body: JSON.stringify({
      grant_type: "refresh_token",
      client_id: env.OLX_CLIENT_ID,
      client_secret: env.OLX_CLIENT_SECRET,
      refresh_token: bundle.refresh_token
    })
  });
  const text = await response.text();
  let data;
  try { data = JSON.parse(text); } catch { throw new Error("OLX повернув некоректну відповідь під час оновлення токена."); }
  if (!response.ok || !data.access_token) throw new Error("OLX не зміг оновити токен (HTTP " + response.status + "). Потрібна повторна авторизація.");
  const updated = {
    ...bundle,
    access_token: data.access_token,
    refresh_token: data.refresh_token || bundle.refresh_token,
    token_type: data.token_type || "Bearer",
    scope: data.scope || bundle.scope || "v2 read write",
    expires_at: Math.floor(Date.now() / 1000) + Math.max(60, Number(data.expires_in) || 900) - 60
  };
  const encrypted = await encryptBundle(updated, env);
  await env.DB.prepare("UPDATE olx_credentials SET encrypted_bundle = ?, updated_at = CURRENT_TIMESTAMP WHERE id = 1").bind(encrypted).run();
  return updated;
}
async function olxApiRequest(env, path, options = {}) {
  let bundle = await loadTokenBundle(env);
  if (!bundle.expires_at || Number(bundle.expires_at) <= Math.floor(Date.now() / 1000) + 30) {
    bundle = await refreshOlxToken(env, bundle);
  }
  const send = token => fetch("https://www.olx.ua/api/partner" + path, {
    method: options.method || "GET",
    headers: {
      "Authorization": "Bearer " + token,
      "Version": "2.0",
      "Accept": "application/json",
      ...(options.body ? { "Content-Type": "application/json" } : {})
    },
    ...(options.body ? { body: JSON.stringify(options.body) } : {})
  });
  let response = await send(bundle.access_token);
  if (response.status === 401 && bundle.refresh_token) {
    bundle = await refreshOlxToken(env, bundle);
    response = await send(bundle.access_token);
  }
  const raw = await response.text();
  let data;
  try { data = raw ? JSON.parse(raw) : {}; } catch { data = { message: "OLX повернув не JSON-відповідь." }; }
  return { response, data };
}
function authorizedAdmin(request, env) {
  return Boolean(env.VARTO_OLX_ADMIN_KEY) && safeEqual(request.headers.get("x-varto-admin-key"), env.VARTO_OLX_ADMIN_KEY);
}
async function olxReadEndpoint(request, env, url) {
  if (request.method !== "GET") return json({ status: "error", message: "Method not allowed." }, 405);
  if (!authorizedAdmin(request, env)) return json({ status: "error", message: "Доступ заборонено." }, 403);
  if (!env.DB || !env.OLX_CLIENT_ID || !env.OLX_CLIENT_SECRET || !env.OLX_TOKEN_ENCRYPTION_KEY) return json({ status: "error", message: "Інтеграція OLX ще не налаштована." }, 503);
  let apiPath;
  if (url.pathname === "/api/olx/categories") {
    const parent = url.searchParams.get("parent_id");
    apiPath = "/categories" + (parent && /^\\d+$/.test(parent) ? "?parent_id=" + parent : "");
  } else if (url.pathname === "/api/olx/category-attributes") {
    const id = url.searchParams.get("id") || "";
    if (!/^\\d+$/.test(id)) return json({ status: "error", message: "Вкажи числовий ID категорії." }, 400);
    apiPath = "/categories/" + id + "/attributes";
  } else if (url.pathname === "/api/olx/category-suggestions") {
    const q = String(url.searchParams.get("q") || "").trim().slice(0, 120);
    if (q.length < 3) return json({ status: "error", message: "Для пошуку категорії введи щонайменше 3 символи." }, 400);
    apiPath = "/categories/suggestion?q=" + encodeURIComponent(q);
  } else if (url.pathname === "/api/olx/me") {
    apiPath = "/users/me";
  } else {
    return null;
  }
  try {
    const { response, data } = await olxApiRequest(env, apiPath);
    return json({ status: response.ok ? "ok" : "error", httpStatus: response.status, data: response.ok ? data : undefined, message: response.ok ? undefined : "OLX API відхилив запит. Перевір доступ і схвалені права застосунку." }, response.ok ? 200 : 502);
  } catch (error) {
    return json({ status: "error", message: String(error?.message || "Не вдалося звернутися до OLX.") }, 503);
  }
}

async function getStatus(request, env) {
  if (request.method !== "GET") return json({ status: "error", message: "Method not allowed." }, 405);
  if (!env.VARTO_OLX_ADMIN_KEY || !safeEqual(request.headers.get("x-varto-admin-key"), env.VARTO_OLX_ADMIN_KEY)) return json({ status: "error", message: "Доступ заборонено." }, 403);
  if (!env.DB) return json({ status: "error", message: "База даних не підключена." }, 503);
  try {
    const row = await env.DB.prepare("SELECT updated_at FROM olx_credentials WHERE id = 1").first();
    return json({ status: "ok", connected: Boolean(row), connectedAt: row?.updated_at || null });
  } catch {
    return json({ status: "error", message: "Спочатку потрібно застосувати міграцію OLX." }, 503);
  }
}
export async function handleOlxRequest(request, env, url) {
  if (url.pathname === "/olx-connect" && request.method === "GET") return connectPage();
  if (url.pathname === "/api/olx/connect") return startConnect(request, env);
  if (url.pathname === CALLBACK_PATH) return handleCallback(request, env, url);
  if (["/api/olx/categories", "/api/olx/category-attributes", "/api/olx/category-suggestions", "/api/olx/me"].includes(url.pathname)) return olxReadEndpoint(request, env, url);\n  if (url.pathname === "/api/olx/status") return getStatus(request, env);
  return null;
}
