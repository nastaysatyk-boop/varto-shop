const FEED_URL = "https://drops.in.ua/feed/235563f1cc070d84/all/prom.xml";

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === "/api/health") {
      return Response.json({ status: "ok", worker: "varto-shop", message: "Worker працює." });
    }

    if (url.pathname === "/api/feed-sample") {
      try {
        const response = await fetch(FEED_URL);
        if (!response.ok) {
          return Response.json({ status: "error", stage: "supplier", httpStatus: response.status }, { status: 502 });
        }
        const reader = response.body?.getReader();
        if (!reader) return Response.json({ status: "error", stage: "stream" }, { status: 502 });

        const decoder = new TextDecoder("utf-8");
        let xml = "";
        let bytes = 0;
        let offer = "";
        while (bytes < 12000000) {
          const part = await reader.read();
          if (part.done) break;
          bytes += part.value.byteLength;
          xml += decoder.decode(part.value, { stream: true });
          const startOffer = xml.indexOf("<offer ");
          if (startOffer !== -1) {
            const endOffer = xml.indexOf("</offer>", startOffer);
            if (endOffer !== -1) {
              offer = xml.slice(startOffer, endOffer + 8);
              break;
            }
          }
          if (xml.length > 200000) xml = xml.slice(-100000);
        }
        await reader.cancel().catch(() => {});

        const fixText = (value) => {
          const bytes = [];
          for (const ch of value) {
            const cp = ch.codePointAt(0);
            if (cp >= 0x80 && cp <= 0x9f) bytes.push(cp);
            else if (cp === 0x178) bytes.push(0x9f);
            else if (cp <= 0xff) bytes.push(cp);
            else return value;
          }
          try { return new TextDecoder("utf-8", { fatal: true }).decode(new Uint8Array(bytes)); }
          catch { return value; }
        };
        const tag = (name) => {
          const match = offer.match(new RegExp("<" + name + ">([\\s\\S]*?)</" + name + ">"));
          if (!match) return null;
          return fixText(match[1].replace(/^<!\\[CDATA\\[/, "").replace(/\\]\\]$/, "").trim());
        };
        const pictures = [...offer.matchAll(/<picture>([\\s\\S]*?)<\\/picture>/g)].map(m => m[1].trim());
        return Response.json({
          status: offer ? "ok" : "not_found",
          bytesScanned: bytes,
          product: offer ? {
            id: (offer.match(/<offer\\s+id="([^"]+)"/) || [])[1] || null,
            name: tag("name"),
            nameUa: tag("name_ua"),
            price: tag("price"),
            currency: tag("currencyId"),
            categoryId: tag("categoryId"),
            vendor: tag("vendor"),
            stock: tag("stock_quantity"),
            status: tag("status"),
            pictures,
            descriptionUaAvailable: /<description_ua>/.test(offer)
          } : null,
          message: offer ? "Знайдено перший товар у XML." : "Перший товар не знайдено в межах 12 МБ."
        });
      } catch (error) {
        return Response.json({ status: "error", stage: "fetch", message: String(error?.message || error) }, { status: 500 });
      }
    }

    if (url.pathname === "/api/feed-check") {
      try {
        const response = await fetch(FEED_URL);
        if (!response.ok) {
          return Response.json(
            { status: "error", stage: "supplier", httpStatus: response.status },
            { status: 502 }
          );
        }

        const reader = response.body?.getReader();
        if (!reader) {
          return Response.json({ status: "error", stage: "stream", message: "DROPS не повернув потік даних." }, { status: 502 });
        }

        // Read only the first available chunk. Do not wait for the first product:
        // the supplier places a very large category list before its offers.
        const first = await reader.read();
        await reader.cancel().catch(() => {});
        const sample = first.value ? new TextDecoder().decode(first.value).slice(0, 4000) : "";

        return Response.json({
          status: "ok",
          contentType: response.headers.get("content-type"),
          firstChunkBytes: first.value?.byteLength || 0,
          streamFinished: Boolean(first.done),
          sample
        });
      } catch (error) {
        return Response.json(
          { status: "error", stage: "fetch", message: String(error?.message || error) },
          { status: 500 }
        );
      }
    }

    return env.ASSETS.fetch(request);
  }
};
