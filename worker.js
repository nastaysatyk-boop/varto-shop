const FEED_URL = "https://drops.in.ua/feed/235563f1cc070d84/all/prom.xml";

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === "/api/feed-check") {
      try {
        const response = await fetch(FEED_URL);
        if (!response.ok) {
          return new Response("Помилка отримання прайсу: " + response.status, { status: 502 });
        }

        const xml = await response.text();
        const firstOfferStart = xml.indexOf("<offer");
        let firstOffer = "";
        if (firstOfferStart !== -1) {
          const firstOfferEnd = xml.indexOf("</offer>", firstOfferStart);
          firstOffer = firstOfferEnd === -1
            ? xml.slice(firstOfferStart, firstOfferStart + 5000)
            : xml.slice(firstOfferStart, firstOfferEnd + 8);
        }

        const result = {
          status: "ok",
          contentType: response.headers.get("content-type"),
          xmlCharacters: xml.length,
          categoryCount: (xml.match(/<category\\b/g) || []).length,
          offerCount: (xml.match(/<offer\\b/g) || []).length,
          firstOffer
        };

        return new Response(JSON.stringify(result), {
          headers: { "Content-Type": "application/json; charset=utf-8" }
        });
      } catch (error) {
        return new Response("Помилка: " + error.message, { status: 500 });
      }
    }

    return env.ASSETS.fetch(request);
  }
};
