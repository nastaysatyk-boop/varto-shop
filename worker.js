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
        const feedContentType = response.headers.get("content-type");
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

        const fixText = (value) => value;
        const rawTag = (name) => {
          const match = offer.match(new RegExp("<" + name + ">([\\s\\S]*?)</" + name + ">"));
          return match ? match[1].replace(/^<!\\[CDATA\\[/, "").replace(/\\]\\]$/, "").trim() : null;
        };
        const tag = (name) => {
          const value = rawTag(name);
          return value === null ? null : fixText(value);
        };
        const codePoints = (value) => value === null ? null :
          [...value].slice(0, 45).map(ch => "U+" + ch.codePointAt(0).toString(16).toUpperCase().padStart(4, "0"));
        const pictures = [...offer.matchAll(/<picture>([\s\S]*?)<\/picture>/g)].map(m => m[1].trim());
        return Response.json({
          status: offer ? "ok" : "not_found",
          bytesScanned: bytes,
          feedContentType,
          xmlDeclaration: (xml.match(/<\\?xml[^>]*\\?>/) || [])[0] || null,
          product: offer ? {
            rawNameCodePoints: codePoints(rawTag("name_ua")),
            repairedNameCodePoints: codePoints(tag("name_ua")),
            id: (offer.match(/<offer\s+id="([^"]+)"/) || [])[1] || null,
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
        }, { headers: { "content-type": "application/json; charset=utf-8" } });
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
